import { describe, expect, it } from "vitest";
import {
  httpHostProtectionOptions,
  wildcardBindExposureWarning,
} from "../../src/server/transportFactory.js";

// Regression guard for the wildcard-bind exposure finding (quality-audit M1):
// a 0.0.0.0 / :: bind disables the Host-header DNS-rebinding guard, and with
// auth mode "none" nothing then restricts which peers can drive the MCP tools.
describe("wildcard HTTP bind exposure", () => {
  it("documents that a wildcard bind drops the DNS-rebinding/Host guard", () => {
    for (const host of ["0.0.0.0", "::"]) {
      const opts = httpHostProtectionOptions(host, 9980);
      expect(opts.enableDnsRebindingProtection).toBe(false);
      expect(opts.allowedHosts).toEqual([]);
    }
  });

  it("keeps the Host guard + allowlist on a specific (loopback) bind", () => {
    const opts = httpHostProtectionOptions("127.0.0.1", 9980);
    expect(opts.enableDnsRebindingProtection).toBe(true);
    expect(opts.allowedHosts).toContain("127.0.0.1:9980");
  });

  describe("wildcardBindExposureWarning", () => {
    it("warns on an unauthenticated wildcard bind (0.0.0.0 / ::)", () => {
      for (const host of ["0.0.0.0", "::"]) {
        const warning = wildcardBindExposureWarning(host, "none");
        expect(warning).toBeDefined();
        expect(warning).toContain("SECURITY");
        expect(warning).toContain(host);
        expect(warning).toContain("all network interfaces");
        expect(warning).toContain("TDMCP_HTTP_AUTH_MODE");
      }
    });

    it("stays silent when a wildcard bind is authenticated", () => {
      expect(wildcardBindExposureWarning("0.0.0.0", "static")).toBeUndefined();
      expect(wildcardBindExposureWarning("0.0.0.0", "oauth")).toBeUndefined();
      expect(wildcardBindExposureWarning("0.0.0.0", "hybrid")).toBeUndefined();
    });

    it("stays silent for a loopback bind regardless of auth mode", () => {
      expect(wildcardBindExposureWarning("127.0.0.1", "none")).toBeUndefined();
      expect(wildcardBindExposureWarning("::1", "none")).toBeUndefined();
      expect(wildcardBindExposureWarning("192.168.1.10", "none")).toBeUndefined();
    });
  });
});
