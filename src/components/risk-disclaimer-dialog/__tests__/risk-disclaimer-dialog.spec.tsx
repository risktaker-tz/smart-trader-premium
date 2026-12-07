import type { ReactNode } from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import RiskDisclaimerDialog from "../risk-disclaimer-dialog";
import { DEFAULT_PREMIUM_RISK_DISCLAIMER } from "../risk-disclaimer-copy";

const mockRequest = jest.fn();
const mockSetting = jest.fn();
const mockStoreAcknowledgment = jest.fn();
const SETTINGS_CHANGED = "smartTradersAppSettingsChanged";

jest.mock("@/utils/premium/api", () => ({
  premiumRequest: (...args: unknown[]) => mockRequest(...args),
}));
jest.mock("@/utils/supabase/appSettings", () => ({
  APP_SETTINGS_CHANGED_EVENT: "smartTradersAppSettingsChanged",
}));
jest.mock("@/utils/settings", () => ({
  getSetting: (...args: unknown[]) => mockSetting(...args),
}));
jest.mock("@/pages/tutorials/dbot-tours/utils", () => ({
  setTourSettings: (...args: unknown[]) => mockStoreAcknowledgment(...args),
}));
jest.mock("@/components/shared_ui/dialog", () => ({
  __esModule: true,
  default: ({
    is_visible,
    onConfirm,
    children,
  }: {
    is_visible: boolean;
    onConfirm: () => void;
    children: ReactNode;
  }) =>
    is_visible ? (
      <div role="dialog">
        {children}
        <button onClick={onConfirm}>Okay</button>
      </div>
    ) : null,
}));
jest.mock("@/components/shared_ui/text", () => ({
  __esModule: true,
  default: ({
    as: Tag = "span",
    children,
  }: {
    as?: "span" | "h2" | "p";
    children: ReactNode;
  }) => <Tag>{children}</Tag>,
}));
jest.mock("mobx-react-lite", () => ({
  observer: (component: unknown) => component,
}));
jest.mock("@deriv-com/translations", () => ({
  localize: (value: string) => value,
}));
jest.mock("@deriv-com/ui", () => ({ useDevice: () => ({ isDesktop: true }) }));

const tick = (ms: number) =>
  act(async () => {
    jest.advanceTimersByTime(ms);
  });

beforeEach(() => {
  jest.useFakeTimers();
  mockRequest.mockReset();
  mockSetting.mockReset();
  mockStoreAcknowledgment.mockReset();
});

afterEach(() => {
  cleanup();
  jest.useRealTimers();
});

it("waits for configured copy, preserves it exactly as plain text, and acknowledges as before", async () => {
  let settle = (_response: unknown) => {};
  mockRequest.mockReturnValue(new Promise((resolve) => (settle = resolve)));
  const closed = jest.fn();
  window.addEventListener("riskDisclaimerClosed", closed);
  try {
    render(<RiskDisclaimerDialog />);
    await tick(300);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    const risk = "Brief approved copy.\n\n<b>Additional instructions</b>";
    await act(async () =>
      settle({ ok: true, data: { risk_disclaimer: risk } }),
    );
    const dialog = screen.getByRole("dialog");
    expect(dialog.querySelector("p")?.textContent).toBe(risk);
    expect(dialog.querySelector("b")).toBeNull();
    expect(mockRequest).toHaveBeenCalledWith("/config", {
      query: { view: "risk-disclaimer" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Okay" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(mockStoreAcknowledgment).toHaveBeenCalledWith(
      expect.any(Number),
      "risk_disclaimer_shown",
    );
    expect(closed).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event("focus"));
    expect(mockRequest).toHaveBeenCalledTimes(1);
  } finally {
    window.removeEventListener("riskDisclaimerClosed", closed);
  }
});

it("opens with detailed canonical copy at the bounded deadline if config never responds", async () => {
  mockRequest.mockReturnValue(new Promise(() => {}));
  render(<RiskDisclaimerDialog />);
  await tick(1199);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  await tick(1);
  expect(screen.getByText(DEFAULT_PREMIUM_RISK_DISCLAIMER)).toBeVisible();
});

it("uses the detailed fallback when the configured setting is blank or unavailable", async () => {
  for (const result of [
    { ok: true, data: { risk_disclaimer: "   " } },
    { ok: false, data: null },
  ]) {
    mockRequest.mockResolvedValueOnce(result);
    render(<RiskDisclaimerDialog />);
    await tick(300);
    expect(screen.getByText(DEFAULT_PREMIUM_RISK_DISCLAIMER)).toBeVisible();
    cleanup();
  }
});

it("refreshes an open notice on risk settings changes or focus but not for unrelated settings", async () => {
  mockRequest
    .mockResolvedValueOnce({
      ok: true,
      data: { risk_disclaimer: "First version" },
    })
    .mockResolvedValueOnce({
      ok: true,
      data: { risk_disclaimer: "Second version" },
    })
    .mockResolvedValueOnce({
      ok: true,
      data: { risk_disclaimer: "Third version" },
    });
  render(<RiskDisclaimerDialog />);
  await tick(300);
  expect(screen.getByText("First version")).toBeVisible();
  await act(async () =>
    window.dispatchEvent(
      new CustomEvent(SETTINGS_CHANGED, { detail: { key: "other" } }),
    ),
  );
  expect(mockRequest).toHaveBeenCalledTimes(1);
  await act(async () =>
    window.dispatchEvent(
      new CustomEvent(SETTINGS_CHANGED, { detail: { key: "risk_disclaimer" } }),
    ),
  );
  expect(screen.getByText("Second version")).toBeVisible();
  await act(async () => window.dispatchEvent(new Event("focus")));
  expect(screen.getByText("Third version")).toBeVisible();
});

it("does not fetch or open if this visitor has already acknowledged the notice", async () => {
  mockSetting.mockReturnValue(1);
  render(<RiskDisclaimerDialog />);
  await tick(1500);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(mockRequest).not.toHaveBeenCalled();
});
