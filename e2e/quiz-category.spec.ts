// e2e/quiz-category.spec.ts
import { expect, test } from "@playwright/test";

// Stub the YouTube IFrame API so the page doesn't hang on network.
const mockYouTubeApi = () => {
  (window as unknown as Record<string, unknown>).YT = {
    Player: class {
      constructor(_el: unknown, opts: { events?: { onReady?: (e: unknown) => void } }) {
        setTimeout(() => opts.events?.onReady?.({ target: this }), 50);
      }
      loadVideoById() {}
      playVideo() {}
      pauseVideo() {}
      stopVideo() {}
      destroy() {}
      getPlayerState() {
        return -1;
      }
    },
    PlayerState: { PLAYING: 1, PAUSED: 2, ENDED: 0, BUFFERING: 3, CUED: 5, UNSTARTED: -1 },
  };
};

test.describe("Category quiz setup", () => {
  test("category page mounts and shows the picker without errors", async ({ page }) => {
    await page.addInitScript(mockYouTubeApi);
    await page.goto("/quiz/category");
    await page.waitForLoadState("networkidle");

    await expect(page.getByText(/application error/i)).not.toBeVisible();
    await expect(page.getByText(/something went wrong/i)).not.toBeVisible();
    await expect(page.getByRole("button", { name: /start category quiz/i })).toBeVisible();
  });

  test("redirects unauthenticated users to sign-in", async ({ browser }) => {
    const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    const page = await ctx.newPage();
    await page.goto("/quiz/category");
    await expect(page).toHaveURL(/sign-in/, { timeout: 8_000 });
    await ctx.close();
  });
});
