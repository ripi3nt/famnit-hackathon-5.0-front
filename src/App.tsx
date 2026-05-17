import { collection, getDocs } from 'firebase/firestore';
import { useEffect, useMemo, useState } from 'react';
import { db } from './firebase';

type AnalyticsDoc = Record<string, unknown>;
type AttributeDoc = Record<string, unknown>;

type SummaryRow = { label: string; value: number | string; accent?: string };

type BreakdownItem = { label: string; value: number };

type SourceDetail = {
  domain: string;
  deviceCount: number;
  recordCount: number;
  topAttributes: BreakdownItem[];
};

function formatPercent(value: number) {
  return `${Math.round(value * 100) / 100}%`;
}

function extractDomain(raw: unknown) {
  const value = String(raw ?? '').trim();
  if (!value) {
    return 'unknown';
  }

  const cleaned = value.replace(/^https?:\/\//i, '').replace(/^www\./i, '');
  const domain = cleaned.split(/[/?#]/)[0].toLowerCase();
  if (domain.includes('.')) {
    return domain;
  }

  try {
    const url = new URL(value.startsWith('http') ? value : `https://${value}`);
    return url.hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return value.toLowerCase();
  }
}

function buildBarData(rows: BreakdownItem[]) {
  const max = Math.max(...rows.map((item) => item.value), 1);
  return rows.map((item) => ({ ...item, width: Math.round((item.value / max) * 100) }));
}

export default function App() {
  const [analytics, setAnalytics] = useState<AnalyticsDoc[]>([]);
  const [attributes, setAttributes] = useState<AttributeDoc[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedSource, setSelectedSource] = useState<string | null>(null);

  useEffect(() => {
    async function load() {
      setLoading(true);
      try {
        const analyticsSnapshot = await getDocs(collection(db, 'analytics'));

        const attributeSnapshotA = await getDocs(collection(db, 'attributes'));
        const attributeSnapshotB = await getDocs(collection(db, 'attribute'));
        const combinedAttributes = [...attributeSnapshotA.docs, ...attributeSnapshotB.docs];

        setAnalytics(analyticsSnapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() })));
        setAttributes(combinedAttributes.map((doc) => ({ id: doc.id, ...doc.data() })));
      } catch (err) {
        console.error(err);
        setError('Unable to load Firestore data. Confirm your `.env` credentials and collection names.');
      } finally {
        setLoading(false);
      }
    }

    load();
  }, []);

  const analyticsCount = analytics.length;

  const emotionNames = ['angry', 'fear', 'happy', 'neutral', 'sad', 'surprise'] as const;

  const analyticsSummary = useMemo(() => {
    if (!analyticsCount) {
      return {
        avgAge: 0,
        avgConfidence: 0,
        topCountry: '—',
        topGender: '—',
        topRace: '—',
        topSource: '—',
        emotionTotals: [] as BreakdownItem[],
        countryTotals: [] as BreakdownItem[],
        genderTotals: [] as BreakdownItem[],
        raceTotals: [] as BreakdownItem[],
        domainTotals: [] as BreakdownItem[],
      };
    }

    const ageValues = analytics
      .map((doc) => Number(doc.age))
      .filter((value) => Number.isFinite(value));

    const avgAge = ageValues.reduce((sum, value) => sum + value, 0) / Math.max(ageValues.length, 1);

    const confidenceValues = analytics
      .map((doc) => Number(doc.emotion_confidence))
      .filter((value) => Number.isFinite(value));

    const avgConfidence = confidenceValues.reduce((sum, value) => sum + value, 0) / Math.max(confidenceValues.length, 1);

    const countMap = (key: string) =>
      analytics.reduce<Record<string, number>>((acc, doc) => {
        const value = String(doc[key] ?? 'Unknown');
        acc[value] = (acc[value] ?? 0) + 1;
        return acc;
      }, {});

    const emotionTotals = emotionNames.map((name) => ({
      label: name,
      value: Math.round(
        analytics
          .map((doc) => Number(doc[name]))
          .filter((value) => Number.isFinite(value))
          .reduce((sum, value) => sum + value, 0) / Math.max(analyticsCount, 1)
      ),
    }));

    const sorted = (map: Record<string, number>) =>
      Object.entries(map)
        .map(([label, value]) => ({ label, value }))
        .sort((a, b) => b.value - a.value);

    const countryTotals = sorted(countMap('country')).slice(0, 6);
    const genderTotals = sorted(countMap('gender')).slice(0, 6);
    const raceTotals = sorted(countMap('race')).slice(0, 6);

    const domainTotals = sorted(
      analytics.reduce<Record<string, number>>((acc, doc) => {
        const domain = extractDomain(doc.url);
        acc[domain] = (acc[domain] ?? 0) + 1;
        return acc;
      }, {})
    ).slice(0, 6);

    return {
      avgAge,
      avgConfidence,
      topCountry: countryTotals[0]?.label ?? 'Unknown',
      topGender: genderTotals[0]?.label ?? 'Unknown',
      topRace: raceTotals[0]?.label ?? 'Unknown',
      topSource: domainTotals[0]?.label ?? 'Unknown',
      emotionTotals,
      countryTotals,
      genderTotals,
      raceTotals,
      domainTotals,
    };
  }, [analytics, analyticsCount]);

  const attributeSummary = useMemo(() => {
    const values = attributes.flatMap((doc) =>
      Object.entries(doc)
        .filter(([key, value]) => key !== 'device_id' && key !== 'id' && typeof value === 'number')
        .map(([label, value]) => ({ label, value: Number(value) }))
    );

    const labelMap = values.reduce<Record<string, { total: number; count: number }>>((acc, item) => {
      if (!acc[item.label]) {
        acc[item.label] = { total: item.value, count: 1 };
      } else {
        acc[item.label].total += item.value;
        acc[item.label].count += 1;
      }
      return acc;
    }, {});

    const list = Object.entries(labelMap).map(([label, data]) => ({
      label,
      value: Math.round((data.total / data.count) * 100) / 100,
    }));

    return list.sort((a, b) => b.value - a.value).slice(0, 8);
  }, [attributes]);

  const selectedSourceDetail = useMemo<SourceDetail | null>(() => {
    if (!selectedSource || !analytics.length || !attributes.length) {
      return null;
    }

    const sourceAnalytics = analytics.filter((doc) => extractDomain(doc.url) === selectedSource);
    const deviceIds = new Set(
      sourceAnalytics
        .map((doc) => String(doc.device_id ?? '').trim())
        .filter((id) => id)
    );

    const sourceAttributes = attributes.filter(
      (doc) => typeof doc.device_id === 'string' && deviceIds.has(doc.device_id)
    );

    const values = sourceAttributes.flatMap((doc) =>
      Object.entries(doc)
        .filter(([key, value]) => key !== 'device_id' && key !== 'id' && typeof value === 'number')
        .map(([label, value]) => ({ label, value: Number(value) }))
    );

    const labelMap = values.reduce<Record<string, { total: number; count: number }>>((acc, item) => {
      if (!acc[item.label]) {
        acc[item.label] = { total: item.value, count: 1 };
      } else {
        acc[item.label].total += item.value;
        acc[item.label].count += 1;
      }
      return acc;
    }, {});

    const topAttributes = Object.entries(labelMap)
      .map(([label, data]) => ({ label, value: Math.round((data.total / data.count) * 100) / 100 }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 12);

    return {
      domain: selectedSource,
      deviceCount: deviceIds.size,
      recordCount: sourceAnalytics.length,
      topAttributes,
    };
  }, [selectedSource, analytics, attributes]);

  const hasConfig = Boolean(import.meta.env.VITE_FIREBASE_PROJECT_ID && import.meta.env.VITE_FIREBASE_API_KEY);

  const summaryRows: SummaryRow[] = [
    { label: 'Active entries', value: analyticsCount },
    { label: 'Average age', value: analyticsSummary.avgAge.toFixed(1) },
    { label: 'Avg emotion confidence', value: `${analyticsSummary.avgConfidence.toFixed(1)}%` },
    { label: 'Top source', value: analyticsSummary.topSource },
  ];

  return (
    <div className="container">
      <header className="header">
        <div className="title-group">
          <h1 className="title">Ad data insights</h1>
          <p className="subtitle">
            Live analytics for your Firestore datasets. This demo aggregates demographics, emotion signals, and attribute confidence to help teams make faster creative decisions.
          </p>
        </div>
        <span className="status-pill">Minimal, modern, demo-ready</span>
      </header>

      {!hasConfig && (
        <div className="card section">
          <h3>Missing Firebase configuration</h3>
          <p style={{ color: '#a6b4d7', margin: 0 }}>
            Add your Firebase config to a `.env` file before loading data.
          </p>
        </div>
      )}

      {loading ? (
        <div className="loader section">
          <span>
            Loading data <span className="dot"></span><span className="dot"></span><span className="dot"></span>
          </span>
        </div>
      ) : error ? (
        <div className="card section">
          <h3>Error</h3>
          <p>{error}</p>
        </div>
      ) : (
        <>
          <div className="grid-cols-4 section">
            {summaryRows.map((row) => (
              <div className="card" key={row.label}>
                <h3>{row.label}</h3>
                <p className="metric">{row.value}</p>
              </div>
            ))}
          </div>

          {selectedSourceDetail && (
            <section className="section detail-panel">
              <div className="detail-card">
                <div className="detail-header">
                  <button className="back-button" onClick={() => setSelectedSource(null)}>
                    ← Back to all sources
                  </button>
                  <div>
                    <h2>{selectedSourceDetail.domain}</h2>
                    <p className="subtitle" style={{ margin: 0 }}>
                      {selectedSourceDetail.recordCount} views · {selectedSourceDetail.deviceCount} unique viewers
                    </p>
                  </div>
                </div>

                <div className="grid-cols-2" style={{ marginTop: 16 }}>
                  <div className="card">
                    <h3>Top viewer attributes</h3>
                    {selectedSourceDetail.topAttributes.length ? (
                      selectedSourceDetail.topAttributes.map((item) => (
                        <div className="list-row" key={item.label}>
                          <span>{item.label.replace(/_/g, ' ')}</span>
                          <span className="badge">{item.value}</span>
                        </div>
                      ))
                    ) : (
                      <p className="empty-state">No attribute matches were found for this source.</p>
                    )}
                  </div>

                  <div className="card">
                    <h3>Matching viewership</h3>
                    <p className="subtitle" style={{ marginTop: 0 }}>
                      This content is linked to viewer profiles by `device_id`, allowing attribute-level insight for a stronger advertising model.
                    </p>
                    <div className="list-row" style={{ marginTop: 24 }}>
                      <span>Matched viewers</span>
                      <span className="badge">{selectedSourceDetail.deviceCount}</span>
                    </div>
                    <div className="list-row">
                      <span>Analytics records</span>
                      <span className="badge">{selectedSourceDetail.recordCount}</span>
                    </div>
                    <div className="list-row">
                      <span>Top attributes shown</span>
                      <span className="badge">{selectedSourceDetail.topAttributes.length}</span>
                    </div>
                  </div>
                </div>
              </div>
            </section>
          )}

          <section className="section">
            <div className="grid-cols-2">
              <div className="card">
                <h2>Emotion averages</h2>
                {buildBarData(analyticsSummary.emotionTotals).map((item) => (
                  <div key={item.label} style={{ marginBottom: 16 }}>
                    <div className="bar-label">
                      <span>{item.label}</span>
                      <span>{item.value}</span>
                    </div>
                    <div className="bar">
                      <div className="bar-fill" style={{ width: `${item.width}%` }} />
                    </div>
                  </div>
                ))}
              </div>

              <div className="card">
                <h2>Attribute strengths</h2>
                {attributeSummary.length ? (
                  attributeSummary.map((item) => (
                    <div className="list-row" key={item.label}>
                      <span>{item.label.replace(/_/g, ' ')}</span>
                      <span className="badge">{item.value}</span>
                    </div>
                  ))
                ) : (
                  <p className="empty-state">No attribute data available.</p>
                )}
              </div>
            </div>
          </section>

          <section className="section grid-cols-4">
            <div className="card">
              <h2>Top countries</h2>
              {buildBarData(analyticsSummary.countryTotals).map((item) => (
                <div key={item.label} style={{ marginBottom: 16 }}>
                  <div className="bar-label">
                    <span>{item.label}</span>
                    <span>{item.value}</span>
                  </div>
                  <div className="bar">
                    <div className="bar-fill" style={{ width: `${item.width}%` }} />
                  </div>
                </div>
              ))}
            </div>

            <div className="card">
              <h2>Top sources</h2>
              {buildBarData(analyticsSummary.domainTotals).map((item) => (
                <button
                  key={item.label}
                  className="source-link"
                  type="button"
                  onClick={() => setSelectedSource(item.label)}
                >
                  <div className="bar-label">
                    <span>{item.label}</span>
                    <span>{item.value}</span>
                  </div>
                  <div className="bar">
                    <div className="bar-fill" style={{ width: `${item.width}%` }} />
                  </div>
                </button>
              ))}
            </div>

            <div className="card">
              <h2>Gender split</h2>
              {buildBarData(analyticsSummary.genderTotals).map((item) => (
                <div key={item.label} style={{ marginBottom: 16 }}>
                  <div className="bar-label">
                    <span>{item.label}</span>
                    <span>{item.value}</span>
                  </div>
                  <div className="bar">
                    <div className="bar-fill" style={{ width: `${item.width}%` }} />
                  </div>
                </div>
              ))}
            </div>

            <div className="card">
              <h2>Race breakdown</h2>
              {buildBarData(analyticsSummary.raceTotals).map((item) => (
                <div key={item.label} style={{ marginBottom: 16 }}>
                  <div className="bar-label">
                    <span>{item.label}</span>
                    <span>{item.value}</span>
                  </div>
                  <div className="bar">
                    <div className="bar-fill" style={{ width: `${item.width}%` }} />
                  </div>
                </div>
              ))}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
