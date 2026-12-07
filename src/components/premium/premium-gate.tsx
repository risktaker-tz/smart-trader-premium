import { type ReactNode, useEffect, useRef } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { usePremiumAccess, isGateExemptPath } from "./premium-context";
import { useTranslations } from "@deriv-com/translations";
import "./premium.scss";

export const PremiumGate = ({ children }: { children: ReactNode }) => {
  const { state, me, refresh } = usePremiumAccess();
  const { localize } = useTranslations();
  const { pathname } = useLocation();
  const previousPath = useRef(pathname);
  useEffect(() => {
    if (previousPath.current === pathname) return;
    previousPath.current = pathname;
    if (!isGateExemptPath(window.location.pathname)) void refresh();
  }, [pathname, refresh]);

  if (isGateExemptPath(window.location.pathname)) return <>{children}</>;
  if (state === "loading")
    return (
      <div className="premium-loading" aria-busy="true">
        <div className="premium-loading__card" role="status">
          Loading Smart Traders Premium…
        </div>
      </div>
    );
  if (state === "unavailable")
    return (
      <main className="premium-shell">
        <section className="premium-card">
          <h1 className="premium-card__title">Checking Premium access</h1>
          <p className="premium-card__subtitle" role="status">
            We could not verify your membership yet. Retry without entering your
            password again.
          </p>
          <button
            type="button"
            className="premium-btn premium-btn--primary"
            onClick={() => void refresh()}
          >
            Retry membership check
          </button>
        </section>
      </main>
    );
  if (state === 'restricted' && me?.deriv_identity_suspended) {
    return (
      <main className='premium-shell'>
        <section className='premium-card' aria-labelledby='premium-identity-suspended'>
          <h1 className='premium-card__title' id='premium-identity-suspended'>Premium access suspended</h1>
          <p className='premium-card__subtitle'>
            Four consecutive sign-ins used an account other than your linked Deriv account.
            Contact an administrator to restore your Premium access. Your Deriv account is unaffected.
          </p>
          <div className='premium-card__actions'>
            <a className='premium-btn premium-btn--primary' href={`${process.env.PREMIUM_BASE_PATH || '/premium'}/contact`}>
              Contact an administrator
            </a>
            <button type='button' className='premium-btn premium-btn--ghost' onClick={() => void refresh()}>
              Refresh membership status
            </button>
          </div>
        </section>
      </main>
    );
  }
  if (state === "restricted" && me?.membership_expired === true) {
    return (
      <main className="premium-shell">
        <section
          className="premium-card"
          aria-labelledby="premium-expired-heading"
        >
          <h1 id="premium-expired-heading" className="premium-card__title">
            {localize("Your Premium subscription has expired")}
          </h1>
          <p className="premium-card__subtitle">
            {localize(
              "Regular Smart Traders tools are still available. Premium server trading is unavailable until you renew. Open contracts can still settle.",
            )}
          </p>
          <div className="premium-card__actions">
            <a
              className="premium-btn premium-btn--primary"
              href="https://dsmarttraders.com/"
            >
              {localize("Open regular Smart Traders tools")}
            </a>
            <a
              className="premium-btn premium-btn--secondary"
              href={`${process.env.PREMIUM_BASE_PATH || "/premium"}/apply`}
            >
              {localize("Renew Premium")}
            </a>
            <button
              type="button"
              className="premium-btn premium-btn--ghost"
              onClick={() => void refresh()}
            >
              {localize("Refresh membership status")}
            </button>
          </div>
        </section>
      </main>
    );
  }
  // Signed-out / pending members are routed to the public Apply page, which
  // hosts the full membership workflow (signup, verification, claim, code,
  // approval status). No duplicate auth surfaces here.
  if (state === "signed_out" || state === "restricted") {
    return <Navigate to="/apply" replace />;
  }
  return (
    <>
      {me?.trading.paused && (
        <div className="premium-alert premium-alert--info" role="status">
          New trading is paused for your membership. You can still use Premium
          and manage open trades.
        </div>
      )}
      {children}
    </>
  );
};

export default PremiumGate;
