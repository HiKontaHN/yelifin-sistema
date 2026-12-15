import { getLandingRoute } from "@/lib/landing-route";
import type { OrgModule } from "@/types";

const eventPermissions = (module: OrgModule) => ({
  can_view: module === "EVENTS",
  can_edit: false,
  can_delete: false,
  show_costs: false,
  show_profit: false,
});

it("omite Eventos como destino cuando el plan no lo incluye, aunque el rol tenga permiso", () => {
  expect(getLandingRoute(eventPermissions, () => false)).toBe("/settings/profile");
});

it("usa Eventos como destino cuando el plan y el rol lo permiten", () => {
  expect(getLandingRoute(eventPermissions, (feature) => feature === "events.manage")).toBe("/events");
});
