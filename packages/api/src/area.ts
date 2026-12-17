// Server-only re-export of province polygon lookup so apps/web/src/lib/* server modules
// never need a bare "@indoquake/regions" import (keeping client bundle guardrails strict).
export { assignArea, describeLocation, type AreaAssignment } from "@indoquake/regions";
