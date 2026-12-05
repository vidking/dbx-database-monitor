import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import store from "../.dbx-store.json";
import pkg from "../package.json";
import { enrichTarget, parseContext } from "../src/lib/host/context";
import { DOCK_COMMAND_ID } from "../src/lib/host/dbx";
import { en } from "../src/lib/i18n/en";
import { es } from "../src/lib/i18n/es";

describe("workbench context", () => {
  it("reads the connection context menu payload", () => {
    expect(parseContext({ id: "c1", dbType: "postgres", name: "Lab", database: "app" })).toEqual({
      surface: "tab",
      target: { connectionId: "c1", dbType: "postgres", name: "Lab", database: "app" },
    });
  });

  it("has no target when opened without a connection", () => {
    expect(parseContext({}).target).toBeNull();
    expect(parseContext(undefined).target).toBeNull();
  });

  it("completes a bare connectionId from the host list", () => {
    const { target, surface } = parseContext({ connectionId: "c1", surface: "dock" });
    expect(surface).toBe("dock");
    expect(enrichTarget(target!, [{ id: "c1", name: "Lab", dbType: "postgres", database: "app" }])).toMatchObject({ dbType: "postgres", database: "app" });
  });
});

describe("package metadata", () => {
  const workbenches = manifest.contributions.filter((item) => item.type === "workbench").map((item) => item.id);

  it("points every action at a declared workbench", () => {
    const actions = manifest.contributions.flatMap((item) => ("action" in item && item.action ? [item.action] : []));
    expect(actions.length).toBeGreaterThan(0);
    for (const action of actions) expect(workbenches).toContain(action.workbench);
    expect(manifest.contributions.map((item) => item.id)).toContain(DOCK_COMMAND_ID);
  });

  // DBX rejects the whole package otherwise; the published schema does not say so.
  it("uses only the menu groups the host accepts", () => {
    const items = manifest.contributions.flatMap((item) => ("items" in item ? (item.items as { group: string }[]) : []));
    expect(items.length).toBeGreaterThan(0);
    for (const item of items) expect(["navigation", "primary", "secondary", "destructive"]).toContain(item.group);
  });

  it("keeps version and permissions consistent, with no extra capability", () => {
    expect(pkg.version).toBe(manifest.version);
    expect(store.permissions).toEqual(manifest.permissions);
    expect(manifest.permissions).toEqual(["host.data:read", "host.connections:read", "host.workbench", "host.storage"]);
    expect(manifest.entrypoints).not.toHaveProperty("backend");
  });

  it("translates every message with the same placeholders", () => {
    const placeholders = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
    for (const key of Object.keys(en) as (keyof typeof en)[]) expect(placeholders(es[key])).toEqual(placeholders(en[key]));
  });
});
