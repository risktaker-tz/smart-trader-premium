import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { premiumAdminAction } from "@/utils/premium/api";
import PremiumOverviewPage from "../PremiumOverviewPage";

jest.mock("@/utils/premium/api", () => ({ premiumAdminAction: jest.fn() }));

const api = premiumAdminAction as jest.Mock;

beforeEach(() => api.mockReset());

function mockOverview(rejectSave = false) {
  let buysEnabled = false;
  api.mockImplementation(async (action, args) => {
    if (action === "overview") {
      return {
        ok: true,
        data: {
          generated_at: "2026-12-07T10:00:00Z",
          clients: { total: 3 },
          incidents: [],
          switches: {
            globalNewBuysEnabled: buysEnabled,
            autonomousEnabled: true,
          },
        },
      };
    }
    if (action === "incidents") {
      return {
        ok: true,
        data: {
          incidents: [
            {
              id: "z",
              status: "open",
              created_at: "2026-12-07T10:00:00Z",
              message: "Open Z",
            },
            {
              id: "a",
              status: "investigating",
              created_at: "2026-12-07T10:00:00Z",
              message: "Open A",
            },
            {
              id: "old",
              status: "resolved",
              created_at: "2026-12-07T10:00:00Z",
              message: "Closed incident",
            },
          ],
        },
      };
    }
    if (action === "admin_set_setting") {
      if (rejectSave) return { ok: false, error: "Could not save now" };
      buysEnabled = args.value === "true";
      return { ok: true, data: { success: true } };
    }
    throw Error(action);
  });
}

test("shows separate labeled switches and changes only the selected stored setting", async () => {
  mockOverview();
  render(<PremiumOverviewPage />);
  const purchases = await screen.findByRole("switch", {
    name: "Global new Premium purchases",
  });
  const autonomous = screen.getByRole("switch", { name: "Autonomous trading" });
  expect(purchases).not.toBeChecked();
  expect(autonomous).toBeChecked();
  expect(screen.queryByText("Closed incident")).not.toBeInTheDocument();
  expect(
    screen
      .getByText("Open A")
      .compareDocumentPosition(screen.getByText("Open Z")),
  ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  fireEvent.click(purchases);
  expect(api).toHaveBeenCalledWith("admin_set_setting", {
    key: "premium_global_new_buys_enabled",
    value: "true",
    reason: "command center switch",
  });
  await waitFor(() => expect(purchases).toBeChecked());
  expect(autonomous).toBeChecked();
});

test("a failed save shows an error and preserves the displayed server state", async () => {
  mockOverview(true);
  render(<PremiumOverviewPage />);
  const purchases = await screen.findByRole("switch", {
    name: "Global new Premium purchases",
  });
  fireEvent.click(purchases);
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Could not save now",
  );
  expect(purchases).not.toBeChecked();
  expect(screen.queryByText("Switch saved.")).not.toBeInTheDocument();
});
