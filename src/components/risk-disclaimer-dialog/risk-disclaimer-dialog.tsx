import React from "react";
import { observer } from "mobx-react-lite";
import { ShieldAlert } from "lucide-react";
import Dialog from "@/components/shared_ui/dialog";
import Text from "@/components/shared_ui/text";
import { setTourSettings } from "@/pages/tutorials/dbot-tours/utils";
import { getSetting } from "@/utils/settings";
import { premiumRequest } from "@/utils/premium/api";
import { APP_SETTINGS_CHANGED_EVENT } from "@/utils/supabase/appSettings";
import { localize } from "@deriv-com/translations";
import { useDevice } from "@deriv-com/ui";
import {
  DEFAULT_PREMIUM_RISK_DISCLAIMER,
  resolveRiskDisclaimer,
} from "./risk-disclaimer-copy";
import "./risk-disclaimer-dialog.scss";

// The shared Dialog requires a `login` prop that is only invoked when the cancel button
// text is 'Log in'; this dialog never triggers it (type-level alias only).
const LocalDialog = Dialog as unknown as React.FC<
  Omit<React.ComponentProps<typeof Dialog>, "login">
>;

const RiskDisclaimerDialog = observer(() => {
  const { isDesktop } = useDevice();
  const [is_visible, setIsVisible] = React.useState(false);
  const [was_visible, setWasVisible] = React.useState(false);
  const [disclaimerText, setDisclaimerText] = React.useState(
    DEFAULT_PREMIUM_RISK_DISCLAIMER,
  );
  const dismissed = React.useRef(false);

  React.useEffect(() => {
    if (getSetting("risk_disclaimer_shown")) return;

    let mounted = true;
    let opened = false;
    let minimumDelayElapsed = false;
    let initialReadFinished = false;
    let requestRevision = 0;
    const openWhenReady = () => {
      if (
        mounted &&
        !dismissed.current &&
        !opened &&
        minimumDelayElapsed &&
        initialReadFinished
      ) {
        opened = true;
        setIsVisible(true);
      }
    };

    // Preserve the initial modal ordering while preferring freshly saved copy.
    const minimumDelay = window.setTimeout(() => {
      minimumDelayElapsed = true;
      openWhenReady();
    }, 300);
    const maximumDelay = window.setTimeout(() => {
      initialReadFinished = true;
      openWhenReady();
    }, 1200);

    const loadDisclaimer = async () => {
      const revision = ++requestRevision;
      try {
        const result = await premiumRequest<{ risk_disclaimer: string | null }>(
          "/config",
          {
            query: { view: "risk-disclaimer" },
          },
        );
        if (
          mounted &&
          !dismissed.current &&
          revision === requestRevision &&
          result.ok
        ) {
          setDisclaimerText(
            resolveRiskDisclaimer(result.data?.risk_disclaimer),
          );
        }
      } catch {
        // The detailed fallback remains available even if the settings read fails.
      } finally {
        if (mounted && revision === requestRevision) {
          initialReadFinished = true;
          window.clearTimeout(maximumDelay);
          openWhenReady();
        }
      }
    };
    const refreshVisibleNotice = () => {
      if (opened && !dismissed.current && document.visibilityState !== "hidden")
        void loadDisclaimer();
    };
    const settingsChanged = (event: Event) => {
      const key = (event as CustomEvent<{ key?: string }>).detail?.key;
      if ((!key || key === "risk_disclaimer") && !dismissed.current)
        void loadDisclaimer();
    };

    void loadDisclaimer();
    window.addEventListener(APP_SETTINGS_CHANGED_EVENT, settingsChanged);
    window.addEventListener("focus", refreshVisibleNotice);
    document.addEventListener("visibilitychange", refreshVisibleNotice);
    return () => {
      mounted = false;
      window.clearTimeout(minimumDelay);
      window.clearTimeout(maximumDelay);
      window.removeEventListener(APP_SETTINGS_CHANGED_EVENT, settingsChanged);
      window.removeEventListener("focus", refreshVisibleNotice);
      document.removeEventListener("visibilitychange", refreshVisibleNotice);
    };
  }, []);

  // Track when dialog closes (any method - button click, outside click, ESC, etc.)
  React.useEffect(() => {
    if (was_visible && !is_visible) {
      // Dialog just closed - store token and trigger welcome modals
      const riskDisclaimerToken = getSetting("risk_disclaimer_shown");
      if (!riskDisclaimerToken) {
        // Store the token so it doesn't show again
        setTourSettings(new Date().getTime(), "risk_disclaimer_shown");
      }

      // Trigger welcome modal to show after risk disclaimer closes
      // Dispatch custom event that welcome modals can listen to
      window.dispatchEvent(new CustomEvent("riskDisclaimerClosed"));
    }
    setWasVisible(is_visible);
  }, [is_visible, was_visible]);

  const handleConfirm = () => {
    dismissed.current = true;
    setIsVisible(false);
  };

  const header_text_size = isDesktop ? "s" : "xs";
  const content_text_size = isDesktop ? "xs" : "xxs";

  return (
    <LocalDialog
      is_visible={is_visible}
      confirm_button_text={localize("Okay")}
      onConfirm={handleConfirm}
      is_mobile_full_width
      className="dc-dialog risk-disclaimer-dialog"
      has_close_icon={false}
      portal_element_id="modal_root"
    >
      <div className="dc-dialog__content__header">
        <span className="risk-disclaimer-dialog__crest" aria-hidden="true">
          <ShieldAlert size={22} />
        </span>
        <Text as="h2" weight="bold" color="prominent" size={header_text_size}>
          {localize("Risk disclaimer")}
        </Text>
      </div>
      <div className="dc-dialog__content__description">
        <Text as="p" size={content_text_size} color="prominent">
          {disclaimerText}
        </Text>
      </div>
    </LocalDialog>
  );
});

export default RiskDisclaimerDialog;
