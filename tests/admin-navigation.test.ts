import assert from "node:assert/strict";
import test from "node:test";
import { activeAdminDestination, showAdminDestination, groupMarketingDestinations, isMarketingDestination } from "../app/lib/admin-navigation";
const destinations = ["/admin", "/admin/users", "/admin/packages", "/admin/marketing", "/admin/marketing/commissions", "/admin/marketing/my-commissions", "/admin/marketing/settlements", "/admin/marketing/my-settlements"];
test("each marketing screen selects only its own sidebar destination", () => {
  for (const pathname of destinations.filter((path) => path.startsWith("/admin/marketing"))) {
    assert.equal(activeAdminDestination(pathname, destinations), pathname);
    assert.equal(destinations.filter((path) => path === activeAdminDestination(pathname, destinations)).length, 1);
  }
});
test("normal nested detail routes retain their parent navigation", () => {
  assert.equal(activeAdminDestination("/admin/packages/package-id", destinations), "/admin/packages");
  assert.equal(activeAdminDestination("/admin/marketing/settlements/statement-id", destinations), "/admin/marketing/settlements");
});
test("dashboard and similarly named paths do not match by substring", () => {
  assert.equal(activeAdminDestination("/admin", destinations), "/admin");
  assert.equal(activeAdminDestination("/admin/users-extra", destinations), null);
  assert.equal(activeAdminDestination("/administrator", destinations), null);
});
test("the representative role shows only its own menus when linked", () => {
  const permissions = ["marketing:own"];
  assert.equal(showAdminDestination("/admin/marketing/my-commissions", "marketing:own", permissions, true), true);
  assert.equal(showAdminDestination("/admin/marketing/my-settlements", "marketing:own", permissions, true), true);
  assert.equal(showAdminDestination("/admin/marketing", "marketing:read", permissions, true), false);
});
test("own menus stay hidden without a profile even for an all-permission admin", () => {
  const permissions = ["marketing:own", "marketing:read", "marketing:commissions"];
  assert.equal(showAdminDestination("/admin/marketing/my-commissions", "marketing:own", permissions, false), false);
  assert.equal(showAdminDestination("/admin/marketing/my-settlements", "marketing:own", permissions, false), false);
  assert.equal(showAdminDestination("/admin/marketing", "marketing:read", permissions, false), true);
});
test("a representative profile never grants missing permissions", () => {
  assert.equal(showAdminDestination("/admin/marketing/my-commissions", "marketing:own", [], true), false);
});

test("permitted marketing links occupy one sidebar entry without changing other destinations", () => {
  const result = groupMarketingDestinations(destinations.map((to) => ({ to, label: to })));
  assert.equal(result.filter((item) => item.group === "marketing").length, 1);
  assert.equal(result.find((item) => item.group === "marketing")?.to, "/admin/marketing");
  assert.deepEqual(result.filter((item) => !item.group).map((item) => item.to), ["/admin", "/admin/users", "/admin/packages"]);
});

test("finance and representative groups link to an allowed page rather than a restricted landing page", () => {
  for (const to of ["/admin/marketing/settlements", "/admin/marketing/my-commissions"]) {
    assert.equal(groupMarketingDestinations([{ to, label: "Original" }])[0].to, to);
  }
  assert.deepEqual(groupMarketingDestinations([{ to: "/admin/users", label: "Users" }]), [{ to: "/admin/users", label: "Users" }]);
});

test("marketing group matching uses path boundaries including detail pages", () => {
  assert.equal(isMarketingDestination("/admin/marketing/my-settlements/id"), true);
  assert.equal(isMarketingDestination("/admin/marketing-extra"), false);
  assert.equal(isMarketingDestination("/admin"), false);
});
