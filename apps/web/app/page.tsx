import { toggleKillSwitch } from "./actions";
import { getDashboardData } from "@/lib/dashboard";
import { formatRatio, formatUsd } from "@/lib/money";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const workspaceId = process.env.DEFAULT_WORKSPACE_ID?.trim();

  if (!workspaceId) {
    return (
      <section className="panel">
        <h1>Dashboard is not configured</h1>
        <p>
          Set <code>DEFAULT_WORKSPACE_ID</code> in <code>.env</code> to load metrics.
        </p>
      </section>
    );
  }

  let data: Awaited<ReturnType<typeof getDashboardData>>;
  try {
    data = await getDashboardData(workspaceId);
  } catch (error) {
    return (
      <section className="panel">
        <h1>Cannot load dashboard</h1>
        <p>{error instanceof Error ? error.message : "Unknown error"}</p>
      </section>
    );
  }
  const toggleAction = toggleKillSwitch.bind(null, data.workspaceId, !data.killSwitchEnabled);

  return (
    <div className="dashboard-grid">
      <section className="panel panel-hero">
        <div className="hero-copy">
          <p className="kicker">Workspace</p>
          <h1>{data.workspaceName}</h1>
          <p>Hard-cap proxy that prevents runaway spend before upstream calls are made.</p>
        </div>

        <form action={toggleAction}>
          <button
            type="submit"
            className={data.killSwitchEnabled ? "button danger" : "button warning"}
          >
            {data.killSwitchEnabled ? "Disable Kill Switch" : "Enable Global Kill Switch"}
          </button>
        </form>
      </section>

      <section className="metric-card">
        <p>Prevented Spend</p>
        <h2>{formatUsd(data.preventedSpendMicroCents)}</h2>
      </section>

      <section className="metric-card">
        <p>Blocked Requests</p>
        <h2>{data.blockedRequests.toLocaleString("en-US")}</h2>
      </section>

      <section className="metric-card">
        <p>Active Burn Rate</p>
        <h2>{formatUsd(data.activeBurnRateMicroCentsPerHour)}/h</h2>
      </section>

      <section className="metric-card">
        <p>Users at Risk (90%+)</p>
        <h2>{data.usersAtRisk.length.toLocaleString("en-US")}</h2>
      </section>

      <section className="panel span-two">
        <div className="section-head">
          <h3>Users at risk</h3>
          <p>Based on hashed user IDs and current usage against configured limits.</p>
        </div>

        {data.usersAtRisk.length === 0 ? (
          <p className="empty-state">No users are close to hard caps.</p>
        ) : (
          <div className="risk-list">
            {data.usersAtRisk.map((row) => (
              <article key={`${row.userHash}:${row.period}`} className="risk-item">
                <div>
                  <p className="hash">{shortHash(row.userHash)}</p>
                  <p className="meta">Period: {row.period}</p>
                </div>
                <div>
                  <p>{formatRatio(row.ratio)} of limit</p>
                  <p className="meta">
                    {formatUsd(row.spendMicroCents)} / {formatUsd(row.limitMicroCents)}
                  </p>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="panel span-two">
        <div className="section-head">
          <h3>Recent blocked logs</h3>
          <p>Requests stopped by hard cap checks before provider billing.</p>
        </div>

        {data.blockedLogs.length === 0 ? (
          <p className="empty-state">No blocked requests yet.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Time (UTC)</th>
                  <th>Provider</th>
                  <th>Model</th>
                  <th>Prevented</th>
                  <th>Reason</th>
                </tr>
              </thead>
              <tbody>
                {data.blockedLogs.map((row) => (
                  <tr key={row.id}>
                    <td>{new Date(row.createdAt).toISOString()}</td>
                    <td>{row.provider}</td>
                    <td>{row.model}</td>
                    <td>{formatUsd(row.totalCostMicroCents)}</td>
                    <td>{row.blockReason ?? "hard_cap"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function shortHash(value: string): string {
  if (value.length <= 14) {
    return value;
  }

  return `${value.slice(0, 8)}...${value.slice(-6)}`;
}
