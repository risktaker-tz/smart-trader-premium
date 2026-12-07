import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import LandingPage from "../landing-page";

const mockLogin = jest.fn();
const mockSignUp = jest.fn();
let mockPending = false;
let mockAuthorized = false;

jest.mock("@/hooks/useApiBase", () => ({
  useApiBase: () => ({ isAuthorized: mockAuthorized }),
}));
jest.mock("@/hooks/useStore", () => ({
  useStore: () => ({ client: { is_logged_in: false } }),
}));
jest.mock("@/hooks/useAuthActions", () => ({
  useAuthActions: () => ({
    handleLogin: mockLogin,
    handleSignUp: mockSignUp,
    signupPending: mockPending,
    signupUnavailable: false,
  }),
}));

let originalObserver: typeof IntersectionObserver;
beforeEach(() => {
  originalObserver = globalThis.IntersectionObserver;
  globalThis.IntersectionObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  } as unknown as typeof IntersectionObserver;
  mockLogin.mockClear();
  mockSignUp.mockClear();
  mockPending = false;
  mockAuthorized = false;
});

afterEach(() => {
  cleanup();
  globalThis.IntersectionObserver = originalObserver;
});

it("keeps each landing benefit and connects both hero actions to the same handlers", () => {
  const { container } = render(<LandingPage />);
  const root = container.querySelector(".landing-page")!;
  const hero = container.querySelector<HTMLElement>(".hero-section")!;
  expect(root.querySelectorAll("[data-landing-cinema]")).toHaveLength(2);
  expect(
    within(hero).getByText("Automated Deriv trading · Members-only"),
  ).toBeVisible();
  expect(hero.querySelectorAll(".hero-section__panel-item")).toHaveLength(4);
  expect(hero.querySelector(".hero-section__panel-mark")).toHaveAttribute(
    "src",
    expect.stringContaining(
      "/custom-logos/gilded-porcelain-full-transparent.png",
    ),
  );
  expect(
    within(hero).getByText(
      "Members trade through their own authorized Deriv account.",
    ),
  ).toBeVisible();
  fireEvent.click(within(hero).getByRole("button", { name: "Log in" }));
  fireEvent.click(
    within(hero).getByRole("button", { name: "Create Deriv account" }),
  );
  expect(mockLogin).toHaveBeenCalledTimes(1);
  expect(mockSignUp).toHaveBeenCalledTimes(1);
});

it("preserves signup pending and hides the sign-in page for an authorized session", () => {
  mockPending = true;
  const { container, rerender } = render(<LandingPage />);
  const hero = container.querySelector<HTMLElement>(".hero-section")!;
  const signup = within(hero).getByRole("button", {
    name: "Create Deriv account",
  });
  expect(signup).toBeDisabled();
  fireEvent.click(signup);
  expect(mockSignUp).not.toHaveBeenCalled();
  mockAuthorized = true;
  rerender(<LandingPage />);
  expect(
    screen.queryByText("Automated Deriv trading · Members-only"),
  ).not.toBeInTheDocument();
});
