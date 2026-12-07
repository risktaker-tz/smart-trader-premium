// Canonical Smart Traders risk copy for a missing Premium setting.
export const DEFAULT_PREMIUM_RISK_DISCLAIMER =
  "Deriv offers complex derivatives, such as options and contracts for difference (“CFDs”). These products may not be suitable for all clients, and trading them puts you at risk. Please make sure that you understand the following risks before trading Deriv products: a) you may lose some or all of the money you invest in the trade, b) if your trade involves currency conversion, exchange rates will affect your profit and loss. You should never trade with borrowed money or with money that you cannot afford to lose.";

export const resolveRiskDisclaimer = (value: unknown): string =>
  typeof value === "string" && value.trim()
    ? value
    : DEFAULT_PREMIUM_RISK_DISCLAIMER;
