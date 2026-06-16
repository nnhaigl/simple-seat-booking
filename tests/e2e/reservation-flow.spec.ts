import { expect, test } from "@playwright/test";

const e2eHoldWindowMs = 5_000;

async function login(page: import("@playwright/test").Page, email: string) {
  await page.goto("/login");
  await page.getByTestId("email-input").fill(email);
  await page.getByTestId("password-input").fill("password123");
  await page.getByTestId("login-submit").click();
  await expect(page.getByTestId("current-user")).toHaveText(email);
}

test.describe.serial("seat reservation flow", () => {
  test("confirms a seat after mock payment", async ({ page }) => {
    await login(page, "alice@example.com");

    await expect(page.getByTestId("seat-grid")).toBeVisible();
    await expect(page.getByTestId("seat-card-A1")).toBeVisible();
    await page.getByTestId("reserve-A1").click();

    await expect(page).toHaveURL(/\/checkout\//);
    await expect(page.getByTestId("checkout-seat")).toHaveText("A1");
    await expect(page.getByTestId("checkout-payment-status")).toHaveText(
      "PENDING",
    );

    await page.reload();
    await expect(page.getByTestId("checkout-seat")).toHaveText("A1");
    await expect(page.getByTestId("checkout-payment-status")).toHaveText(
      "PENDING",
    );

    await page.getByTestId("complete-payment").click();

    await expect(page).toHaveURL(/\/reservation\//);
    await expect(page.getByTestId("reservation-seat")).toHaveText("A1");
    await expect(page.getByTestId("reservation-status")).toHaveText("CONFIRMED");
    await expect(page.getByTestId("reservation-payment-status")).toHaveText(
      "COMPLETED",
    );

    await page.getByRole("link", { name: "Back to seats" }).click();
    await expect(page.getByTestId("seat-status-A1")).toHaveText("RESERVED");
    await expect(page.getByTestId("reserve-A1")).toBeDisabled();
  });

  test("shows confirmed seats as unavailable to another user", async ({ page }) => {
    await login(page, "bob@example.com");

    await expect(page.getByTestId("seat-status-A1")).toHaveText("RESERVED");
    await expect(page.getByTestId("reserve-A1")).toBeDisabled();
  });

  test("does not confirm payment after the hold expires", async ({ page }) => {
    await login(page, "bob@example.com");

    await page.getByTestId("reserve-A2").click();
    await expect(page).toHaveURL(/\/checkout\//);
    await expect(page.getByTestId("checkout-seat")).toHaveText("A2");
    await expect(page.getByTestId("checkout-payment-status")).toHaveText(
      "PENDING",
    );

    await page.waitForTimeout(e2eHoldWindowMs + 500);
    await page.getByTestId("complete-payment").click();

    await expect(page.getByTestId("checkout-error")).toContainText(
      "Reservation hold has expired.",
    );

    await page.goto("/");
    await expect(page.getByTestId("seat-status-A2")).toHaveText("AVAILABLE");
    await expect(page.getByTestId("reserve-A2")).toBeEnabled();
  });

  test("releases a held seat when the user logs out", async ({ page }) => {
    await login(page, "bob@example.com");

    await page.getByTestId("reserve-A2").click();
    await expect(page).toHaveURL(/\/checkout\//);
    await expect(page.getByTestId("checkout-seat")).toHaveText("A2");

    await page.getByTestId("logout-button").click();
    await expect(page).toHaveURL(/\/login/);

    await login(page, "alice@example.com");
    await expect(page.getByTestId("seat-status-A2")).toHaveText("AVAILABLE");
    await expect(page.getByTestId("reserve-A2")).toBeEnabled();
  });
});
