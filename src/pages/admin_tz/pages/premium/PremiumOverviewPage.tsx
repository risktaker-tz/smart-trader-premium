import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { useTranslations } from "@deriv-com/translations";
import { premiumAdminAction } from "@/utils/premium/api";
import "@/components/premium/premium.scss";
import "./premium-command-center.scss";

type TOverview = {
  generated_at: string;
  clients: { total: number; by_status: Record<string, number> };
  active_subscriptions: number;
  pending_claims: number;
  active_codes: number;
  active_sessions: number;
  open_contracts: number;
  expiring_in_7_days: number;
  incidents: Array<{
    id: string;
    type: string;
    severity: string;
    status: string;
    message: string;
    created_at: string;
  }>;
  switches: { globalNewBuysEnabled: boolean; autonomousEnabled: boolean };
};

type TIncident = {
  id: string;
  type: string;
  severity: string;
  status: string;
  message: string;
  created_at: string;
};

const PremiumOverviewPage = () => {
  const { localize } = useTranslations();
  const [overview, setOverview] = useState<TOverview | null>(null);
  const [incidents, setIncidents] = useState<TIncident[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [overviewResponse, incidentsResponse] = await Promise.all([
        premiumAdminAction<TOverview>("overview"),
        premiumAdminAction<{ incidents: TIncident[] }>("incidents"),
      ]);
      if (!overviewResponse.ok || !overviewResponse.data)
        throw new Error(overviewResponse.error || "Failed to load overview");
      setOverview(overviewResponse.data);
      const rows = incidentsResponse.ok
        ? incidentsResponse.data?.incidents
        : overviewResponse.data.incidents;
      setIncidents(
        (rows || [])
          .filter(
            (incident) =>
              incident.status === "open" || incident.status === "investigating",
          )
          .sort(
            (a, b) =>
              b.created_at.localeCompare(a.created_at) ||
              a.id.localeCompare(b.id),
          ),
      );
    } catch (err) {
      setError((err as Error)?.message || "Failed to load overview");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const toggleGlobalSwitch = async (key: string, value: string) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await premiumAdminAction<{ success: boolean }>(
        "admin_set_setting",
        {
          key,
          value,
          reason: "command center switch",
        },
      );
      if (!result.ok || result.data?.success !== true)
        throw new Error(result.error || localize("Could not save the switch."));
      setNotice(localize("Switch saved."));
      await load();
    } catch (err) {
      setError(
        (err as Error)?.message || localize("Could not save the switch."),
      );
    } finally {
      setBusy(false);
    }
  };

  const resolveIncident = async (incidentId: string) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await premiumAdminAction("set_incident_status", {
        incident_id: incidentId,
        status: "resolved",
      });
      if (!result.ok)
        throw new Error(
          result.error || localize("Could not resolve the incident."),
        );
      await load();
    } catch (err) {
      setError(
        (err as Error)?.message || localize("Could not resolve the incident."),
      );
    } finally {
      setBusy(false);
    }
  };

  if (loading && !overview)
    return <div className="premium-page">{localize("Loading overview…")}</div>;

  const kpis = overview
    ? [
        ["Clients", overview.clients.total],
        ["Active subscriptions", overview.active_subscriptions],
        ["Pending payment reviews", overview.pending_claims],
        ["Expiring ≤7 days", overview.expiring_in_7_days],
        ["Active sessions", overview.active_sessions],
        ["Open contracts", overview.open_contracts],
        ["Active codes", overview.active_codes],
      ]
    : [];

  return (
    <div className="premium-page">
      <div className="premium-page__header">
        <div>
          <h2>{localize("Command Center")}</h2>
          <p className="premium-page__hint">
            {overview
              ? `${localize("Data as of")} ${new Date(overview.generated_at).toLocaleString()} (UTC derived)`
              : ""}
          </p>
        </div>
        <button
          className="premium-btn premium-btn--ghost"
          onClick={load}
          disabled={busy || loading}
        >
          <RefreshCw size={14} /> {localize("Refresh")}
        </button>
      </div>
      {error && (
        <div className="premium-alert premium-alert--error" role="alert">
          {error}
        </div>
      )}
      {notice && (
        <div className="premium-alert premium-alert--info" role="status">
          {notice}
        </div>
      )}
      <section className="premium-section command-center-switches">
        <h3>{localize("Trading controls")}</h3>
        {overview ? (
          <div className="command-center-switches__rows">
            {[
              {
                key: "premium_global_new_buys_enabled",
                label: localize("Global new Premium purchases"),
                explanation: localize(
                  "When off, new Premium purchases stop. Open contracts can still settle.",
                ),
                enabled: overview.switches.globalNewBuysEnabled,
              },
              {
                key: "premium_autonomous_enabled",
                label: localize("Autonomous trading"),
                explanation: localize(
                  "Allows offline server execution for eligible members. It does not override the global purchase switch or membership eligibility.",
                ),
                enabled: overview.switches.autonomousEnabled,
              },
            ].map(({ key, label, explanation, enabled }) => (
              <div key={key} className="command-center-switches__row">
                <label htmlFor={key}>
                  <strong id={`${key}-label`}>{label}</strong>
                  <span id={`${key}-description`}>{explanation}</span>
                </label>
                <div className="command-center-switches__control">
                  <span aria-hidden="true">
                    {enabled ? localize("On") : localize("Off")}
                  </span>
                  <input
                    id={key}
                    type="checkbox"
                    role="switch"
                    aria-labelledby={`${key}-label`}
                    aria-describedby={`${key}-description`}
                    checked={enabled}
                    disabled={busy || loading}
                    onChange={(event) =>
                      void toggleGlobalSwitch(
                        key,
                        String(event.currentTarget.checked),
                      )
                    }
                  />
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="premium-page__hint">
            {localize(
              "Switch states could not be verified. Refresh to try again.",
            )}
          </p>
        )}
      </section>
      <section className="premium-section">
        <h3>{localize("At a glance")}</h3>
        <div className="premium-kpis">
          {kpis.map(([label, value]) => (
            <div className="premium-kpi" key={String(label)}>
              <div className="premium-kpi__label">
                {localize(String(label))}
              </div>
              <div className="premium-kpi__value">{String(value ?? 0)}</div>
            </div>
          ))}
        </div>
      </section>
      <section className="premium-section">
        <h3>{localize("Open incidents")}</h3>
        {incidents.length === 0 && (
          <p className="premium-page__hint">{localize("No open incidents.")}</p>
        )}
        {incidents.map((incident) => (
          <div
            key={incident.id}
            className="premium-alert premium-alert--error"
            style={{ alignItems: "flex-start" }}
          >
            <AlertTriangle size={16} />
            <div style={{ flex: 1 }}>
              <strong>
                [{incident.severity}] {incident.type}
              </strong>
              <div>{incident.message}</div>
              <small>{new Date(incident.created_at).toLocaleString()}</small>
            </div>
            <button
              className="premium-btn premium-btn--ghost"
              disabled={busy}
              onClick={() => resolveIncident(incident.id)}
            >
              {localize("Resolve")}
            </button>
          </div>
        ))}
      </section>
    </div>
  );
};

export default PremiumOverviewPage;
