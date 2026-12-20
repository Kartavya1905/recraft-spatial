/**
 * Runtime-validated API contracts (v1). Mirrors backend/app/schemas. Unknown extra fields are
 * tolerated, but every field the UI relies on is checked before use.
 */
import { z } from "zod";

// zod 4 probes `new Function("")` to decide whether to compile fast parsers. Our production CSP forbids eval, so the
// probe only produced a CSP error in the console (QA D-11). Jitless mode skips the probe; validation is identical.
z.config({ jitless: true });

export const DimensionsZ = z.object({
  shape: z.enum(["cylinder", "box", "flat"]),
  diameter: z.number().nullable().optional(),
  width: z.number().nullable().optional(),
  depth: z.number().nullable().optional(),
  height: z.number(),
});

export const SafetyFlagZ = z.object({
  code: z.string(),
  severity: z.enum(["block", "confirm", "info"]),
  message: z.string(),
});

const Prov = z.enum(["model_predicted", "user_corrected", "user_confirmed"]);

export const ItemZ = z.object({
  id: z.string(),
  label: z.string(),
  display_name: z.string(),
  material: z.string(),
  confidence: z.number().nullable().optional(),
  bbox: z.array(z.number()).length(4).nullable().optional(),
  instance_bboxes: z.array(z.array(z.number()).length(4)).optional().default([]),
  quantity: z.number().int(),
  dimensions_cm: DimensionsZ.nullable().optional(),
  condition: z.enum(["clean", "dirty", "damaged", "unknown"]),
  condition_flags: z.array(z.string()),
  source: z.enum(["vision_model", "demo_fixture", "user_added"]),
  provenance: z.object({
    label: Prov,
    material: Prov,
    dimensions: Prov.nullable().optional(),
    condition: Prov.nullable().optional(),
    quantity: Prov,
  }),
  reuse_status: z.enum(["eligible", "requires_confirmation", "blocked"]),
  safety_flags: z.array(SafetyFlagZ),
});

export const PartZ = z.object({
  part_id: z.string(),
  name: z.string(),
  role: z.string(),
  source_object_id: z.string().nullable(),
  source_unit: z.number().nullable().optional(),
  geometry_type: z.enum(["box", "cylinder"]),
  dimensions_cm: z.record(z.string(), z.number()),
  position_cm: z.tuple([z.number(), z.number(), z.number()]),
  rotation_deg: z.tuple([z.number(), z.number(), z.number()]),
  material: z.enum(["cardboard", "plastic", "glass", "metal", "paper", "soil", "plant", "paint", "twine", "cord", "led", "water"]),
  color_hex: z.string().nullable().optional(),
  open_top: z.boolean(),
});

export const DimsCMZ = z.object({ width: z.number(), depth: z.number(), height: z.number() });

export const DesignSpecZ = z.object({
  spec_version: z.string(),
  design_id: z.string(),
  recipe_type: z.string(),
  dimensions_cm: DimsCMZ,
  parts: z.array(PartZ),
});

export const AllocationRowZ = z.object({
  item_id: z.string(),
  display_name: z.string(),
  available_quantity: z.number(),
  allocated_quantity: z.number(),
  remaining_quantity: z.number(),
  used_by_parts: z.array(z.string()),
});

export const CandidateZ = z.object({
  design_id: z.string(),
  recipe_type: z.string(),
  recipe_name: z.string(),
  name: z.string(),
  description: z.string(),
  params: z.record(z.string(), z.union([z.string(), z.number()])),
  plan_version: z.number(),
  status: z.enum(["current", "stale"]),
  spec: DesignSpecZ,
  allocation: z.array(AllocationRowZ),
  consumed_item_ids: z.array(z.string()),
  additional_materials: z.array(z.object({ key: z.string(), name: z.string(), owned: z.boolean(), reason: z.string() })),
  tools_required: z.array(z.string()),
  safety_notes: z.array(z.string()),
  steps: z.array(z.object({ n: z.number(), text: z.string(), caution: z.string().nullable().optional() })),
  expected_use: z.string(),
  score: z.object({
    reuse: z.number(), purchases: z.number(), goal_match: z.number(), simplicity: z.number(), fit: z.number(),
    total: z.number(),
  }),
  zero_buy: z.boolean(),
  mount: z.enum(["surface", "wall"]).optional().default("surface"),
  finish: z.string().optional().default("natural"),
  origin: z.enum(["generated", "redesign", "restyle"]),
  parent_design_id: z.string().nullable().optional(),
});

export const SurfaceZ = z.object({
  surface_id: z.string().nullable().optional(),
  name: z.string(),
  surface_type: z.enum(["desk", "shelf", "table", "floor", "drawer", "wall"]),
  available_width_cm: z.number(),
  available_depth_cm: z.number(),
  available_height_cm: z.number(),
  clearance_cm: z.number(),
  measurement_source: z.enum(["user_confirmed", "user_estimate", "ar_scan"]),
  height_from_floor_cm: z.number().nullable().optional(),
  scan_position_m: z.tuple([z.number(), z.number(), z.number()]).nullable().optional(),
  scan_yaw_deg: z.number().nullable().optional(),
  // Where each number came from (AR scans): measured by the runtime, estimated, confirmed by the user, or unknown.
  dimension_sources: z.partialRecord(z.enum(["width", "depth", "height", "elevation"]),
    z.enum(["measured", "estimated", "user_confirmed", "unknown"])).nullable().optional(),
  category_confidence: z.number().nullable().optional(),
});

export const RoomScanZ = z.object({
  method: z.enum(["webxr_planes", "webxr_hit_test", "camera_360", "manual"]),
  coverage_deg: z.number(),
  planes_detected: z.number(),
  frames_captured: z.number(),
  created_at: z.string().nullable().optional(),
  note: z.string().nullable().optional(),
});

export const RejectionZ = z.object({ recipe_type: z.string(), reason_code: z.string(), message: z.string() });

export const AnalysisZ = z.object({
  analysis_id: z.string(),
  source: z.enum(["vision_model", "demo_fixture"]),
  model: z.string().nullable(),
  width: z.number(),
  height: z.number(),
  inference_ms: z.number().nullable(),
  detections: z.number(),
  groups: z.number().nullable().optional(),
  created_at: z.string(),
  note: z.string().nullable().optional(),
});

export const ProjectZ = z.object({
  project_id: z.string(),
  plan_version: z.number(),
  goal: z.string(),
  tools: z.array(z.string()),
  supplies: z.array(z.string()),
  jurisdiction_id: z.string().nullable(),
  surfaces: z.array(SurfaceZ),
  inventory: z.array(ItemZ),
  analyses: z.array(AnalysisZ),
  designs: z.record(z.string(), CandidateZ),
  design_order: z.array(z.string()),
  rejections: z.array(RejectionZ),
  selected_design_id: z.string().nullable(),
  builds: z.array(z.object({ design_id: z.string(), design_name: z.string(), confirmed_at: z.string(),
    units_reused: z.number(), note: z.string().nullable().optional() })),
  uses_demo_data: z.boolean(),
  room_scan: RoomScanZ.nullable().optional(),
});

export const PlacementZ = z.object({
  design_id: z.string(),
  surface_id: z.string().nullable(),
  surface_name: z.string(),
  fits: z.boolean(),
  rotation_deg: z.union([z.literal(0), z.literal(90)]),
  footprint_cm: DimsCMZ,
  violations: z.array(z.object({ dimension: z.enum(["width", "depth", "height"]), required_cm: z.number(),
    available_cm: z.number(), excess_cm: z.number() })),
  margins_cm: z.record(z.string(), z.number()),
  warnings: z.array(z.string()),
  score: z.number(),
  provisional: z.boolean().optional().default(false),
  unverified: z.array(z.string()).optional().default([]),
});

export const RedesignZ = z.object({
  outcome: z.enum(["fits_as_is", "fits_rotated", "redesigned", "no_feasible_design"]),
  message: z.string(),
  original_evaluation: PlacementZ,
  design: CandidateZ.nullable(),
  evaluation: PlacementZ.nullable(),
  attempts: z.array(z.object({ recipe_type: z.string(), params: z.record(z.string(), z.union([z.string(), z.number()])),
    dimensions_cm: DimsCMZ.nullable(), outcome: z.string() })),
});

export const WastePlanZ = z.object({
  jurisdiction_id: z.string().nullable(),
  jurisdiction_name: z.string().nullable(),
  authority: z.string().nullable(),
  authority_contact: z.string().nullable(),
  selected_design_id: z.string().nullable(),
  dispositions: z.array(z.object({
    item_id: z.string(), display_name: z.string(), material: z.string(), quantity: z.number(),
    state: z.enum(["allocated_to_design", "available_for_reuse", "recyclable", "compost", "donation_drop_off",
      "regular_waste", "special_disposal", "unknown"]),
    summary: z.string(), design_id: z.string().nullable().optional(),
    guidance: z.object({ rule_id: z.string(), stream_label: z.string(), preparation: z.string(),
      exceptions: z.array(z.string()), conditional: z.string().nullable().optional(), source_title: z.string(),
      source_url: z.string(), verified_on: z.string() }).nullable().optional(),
    reuse_ideas: z.array(z.string()),
  })),
  totals: z.record(z.string(), z.number()),
  accounted_units: z.number(),
  inventory_units: z.number(),
});

export const CatalogZ = z.object({
  materials: z.array(z.string()),
  labels: z.array(z.object({ label: z.string(), display_name: z.string(), material: z.string(),
    typical_dimensions_cm: DimensionsZ.nullable(), hazard: z.string().nullable() })),
  recipes: z.array(z.object({ type: z.string(), name: z.string(), summary: z.string(),
    mount: z.string().optional(), decorative: z.boolean().optional() })),
  finishes: z.array(z.object({ key: z.string(), name: z.string(), color: z.string().nullable(),
    supply: z.string().nullable() })).optional().default([]),
  goals: z.array(z.object({ key: z.string(), label: z.string() })),
  tools: z.array(z.object({ key: z.string(), label: z.string() })),
  supplies: z.array(z.object({ key: z.string(), label: z.string() })),
  jurisdictions: z.array(z.object({ id: z.string(), name: z.string(), verified_on: z.string(), authority: z.string() })),
  demo_scenarios: z.array(z.object({ id: z.string(), title: z.string(), note: z.string() })),
  samples: z.array(z.string()),
});

export const HealthZ = z.object({
  status: z.string(),
  version: z.string(),
  demo_mode: z.boolean(),
  vision: z.object({ enabled: z.boolean(), available: z.boolean(), loaded: z.boolean(), model: z.string(),
    device: z.string().nullable() }),
});

export const RecommendationZ = z.object({
  design_id: z.string(),
  surface_id: z.string().nullable(),
  surface_name: z.string(),
  surface_type: z.string(),
  compatible: z.boolean(),
  fits: z.boolean(),
  score: z.number(),
  reasons: z.array(z.string()),
  cautions: z.array(z.string()),
  anchor: z.object({ offset_x_cm: z.number(), offset_z_cm: z.number(), mount_height_cm: z.number().nullable().optional(),
    rotation_deg: z.union([z.literal(0), z.literal(90)]) }).nullable(),
  evaluation: PlacementZ.nullable(),
});

export const RoomPlanZ = z.object({
  goal: z.string(),
  surfaces_considered: z.number(),
  entries: z.array(z.object({ design: CandidateZ, best: RecommendationZ.nullable(), alternatives: z.array(RecommendationZ),
    combined_score: z.number() })),
  rejections: z.array(RejectionZ),
  message: z.string(),
});

export type Item = z.infer<typeof ItemZ>;
export type RoomScan = z.infer<typeof RoomScanZ>;
export type Recommendation = z.infer<typeof RecommendationZ>;
export type RoomPlan = z.infer<typeof RoomPlanZ>;
export type Dimensions = z.infer<typeof DimensionsZ>;
export type Part = z.infer<typeof PartZ>;
export type DesignSpec = z.infer<typeof DesignSpecZ>;
export type Candidate = z.infer<typeof CandidateZ>;
export type Surface = z.infer<typeof SurfaceZ>;
export type Project = z.infer<typeof ProjectZ>;
export type Placement = z.infer<typeof PlacementZ>;
export type Redesign = z.infer<typeof RedesignZ>;
export type WastePlan = z.infer<typeof WastePlanZ>;
export type Catalog = z.infer<typeof CatalogZ>;
export type Health = z.infer<typeof HealthZ>;
export type Rejection = z.infer<typeof RejectionZ>;
export type Analysis = z.infer<typeof AnalysisZ>;
