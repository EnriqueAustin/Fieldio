import { describe, expect, it, vi } from "vitest";
import { assertHuman } from "../src/modules/bookings/turnstile";

const reply = (body: unknown) =>
  vi.fn().mockResolvedValue({ json: async () => body });

describe("assertHuman (Turnstile)", () => {
  it("is a no-op when no secret is configured", async () => {
    const fetchImpl = reply({ success: false });
    await expect(
      assertHuman(undefined, "1.2.3.4", { secret: "", fetchImpl }),
    ).resolves.toBeUndefined();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("requires a token when a secret is set", async () => {
    const fetchImpl = reply({ success: true });
    await expect(
      assertHuman(undefined, undefined, { secret: "s", fetchImpl }),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("passes when Cloudflare says success, sending secret, token and IP", async () => {
    const fetchImpl = reply({ success: true });
    await assertHuman("tok", "1.2.3.4", { secret: "s", fetchImpl });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(
      "https://challenges.cloudflare.com/turnstile/v0/siteverify",
    );
    expect(JSON.parse(init.body)).toEqual({
      secret: "s",
      response: "tok",
      remoteip: "1.2.3.4",
    });
  });

  it("rejects a failed or reused token", async () => {
    const fetchImpl = reply({
      success: false,
      "error-codes": ["timeout-or-duplicate"],
    });
    await expect(
      assertHuman("tok", undefined, { secret: "s", fetchImpl }),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it("fails closed when Cloudflare cannot be reached", async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new Error("ECONNRESET"));
    await expect(
      assertHuman("tok", undefined, { secret: "s", fetchImpl }),
    ).rejects.toMatchObject({ statusCode: 503 });
  });
});
