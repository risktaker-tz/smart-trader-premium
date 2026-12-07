import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { usePremiumAccess } from "../premium-context";
import PremiumGate from "../premium-gate";

jest.mock("../premium-context", () => ({
  usePremiumAccess: jest.fn(),
  isGateExemptPath: () => false,
}));

const getAccess = usePremiumAccess as jest.Mock;
const refresh = jest.fn();
function view(state: string, membership_expired?: boolean, deriv_identity_suspended = false) {
  getAccess.mockReturnValue({
    state,
    me: { membership_expired, deriv_identity_suspended, trading: {} },
    refresh,
  });
  render(
    <MemoryRouter initialEntries={["/home"]}>
      <Routes>
        <Route
          path="/home"
          element={
            <PremiumGate>
              <p>Paid workspace</p>
            </PremiumGate>
          }
        />
        <Route path="/apply" element={<p>Membership application</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

test("verified expired members get regular tools and renewal without mounting the paid workspace", () => {
  view("restricted", true);
  expect(
    screen.getByRole("link", { name: "Open regular Smart Traders tools" }),
  ).toHaveAttribute("href", "https://dsmarttraders.com/");
  expect(
    screen.getByRole("link", { name: "Renew Premium" }).getAttribute("href"),
  ).toMatch(/\/apply$/);
  expect(screen.queryByText("Paid workspace")).not.toBeInTheDocument();
  fireEvent.click(
    screen.getByRole("button", { name: "Refresh membership status" }),
  );
  expect(refresh).toHaveBeenCalled();
});

test.each(["signed_out", "restricted"])(
  "unverified eligibility in %s retains Apply route",
  (state) => {
    view(state);
    expect(screen.getByText("Membership application")).toBeVisible();
    expect(screen.queryByText("Paid workspace")).not.toBeInTheDocument();
  },
);

test("active members still get the paid workspace", () => {
  view("approved", false);
  expect(screen.getByText("Paid workspace")).toBeVisible();
});

test("a Deriv suspension offers administrator help without loading the workspace", () => {
  view("restricted", false, true);
  expect(screen.getByRole("heading", { name: "Premium access suspended" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Refresh membership status" })).toBeVisible();
  expect(screen.queryByText("Paid workspace")).not.toBeInTheDocument();
});
