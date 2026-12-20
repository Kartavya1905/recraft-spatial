/**
 * Parametric geometry factory: DesignSpec (cm) -> three.js Group (metres).
 * Every mesh keeps its part id, role and source inventory object in userData so the
 * exported GLB and the viewer stay traceable to the material allocation.
 */
import * as THREE from "three";
import type { DesignSpec, Part } from "./schemas";
import { cmToM } from "./units";

const COLORS: Record<Part["material"], number> = {
  cardboard: 0xb98d5a,
  plastic: 0x9fc7d8,
  glass: 0xcfe6e3,
  metal: 0xb8bcc2,
  paper: 0xefe9dc,
  soil: 0x4a3626,
  plant: 0x4f8a4b,
  paint: 0x8fae8b,
  twine: 0xc8a96e,
  cord: 0x8a6f4d,
  led: 0xffd27a,
  water: 0x7fb8d9,
};

export function makeMaterial(kind: Part["material"], colorHex?: string | null): THREE.Material {
  const color = colorHex ? new THREE.Color(colorHex).getHex() : COLORS[kind];
  switch (kind) {
    case "paint":
      return new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0, side: THREE.DoubleSide });
    case "led":
      return new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.9, roughness: 0.4 });
    case "glass":
      return new THREE.MeshPhysicalMaterial({ color, roughness: 0.05, metalness: 0, transmission: 0.6,
        transparent: true, opacity: 0.45, thickness: 0.002, side: THREE.DoubleSide });
    case "plastic":
      return new THREE.MeshPhysicalMaterial({ color, roughness: 0.25, transparent: true, opacity: 0.7,
        side: THREE.DoubleSide });
    case "metal":
      return new THREE.MeshStandardMaterial({ color, roughness: 0.3, metalness: 0.85, side: THREE.DoubleSide });
    case "water":
      return new THREE.MeshPhysicalMaterial({ color, roughness: 0.1, transparent: true, opacity: 0.4, side: THREE.DoubleSide });
    case "plant":
      return new THREE.MeshStandardMaterial({ color, roughness: 0.8 });
    default:
      return new THREE.MeshStandardMaterial({ color, roughness: 0.9, metalness: 0, side: THREE.DoubleSide });
  }
}

function partMesh(p: Part): THREE.Mesh {
  let geom: THREE.BufferGeometry;
  if (p.geometry_type === "box") {
    geom = new THREE.BoxGeometry(cmToM(p.dimensions_cm.width), cmToM(p.dimensions_cm.height), cmToM(p.dimensions_cm.depth));
  } else {
    const r = cmToM(p.dimensions_cm.diameter / 2);
    geom = new THREE.CylinderGeometry(r, r, cmToM(p.dimensions_cm.height), 40, 1, p.open_top);
  }
  const mesh = new THREE.Mesh(geom, makeMaterial(p.material, p.color_hex));
  mesh.name = `${p.part_id}:${p.name}`;
  mesh.position.set(cmToM(p.position_cm[0]), cmToM(p.position_cm[1]), cmToM(p.position_cm[2]));
  mesh.rotation.set(
    THREE.MathUtils.degToRad(p.rotation_deg[0]), THREE.MathUtils.degToRad(p.rotation_deg[1]),
    THREE.MathUtils.degToRad(p.rotation_deg[2]),
  );
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.userData = { partId: p.part_id, role: p.role, sourceObjectId: p.source_object_id, material: p.material };
  if (p.geometry_type === "cylinder" && p.open_top) {
    // closed bottom disc so open containers read correctly
    const disc = new THREE.Mesh(new THREE.CircleGeometry(cmToM(p.dimensions_cm.diameter / 2), 40), mesh.material);
    disc.rotation.x = -Math.PI / 2;
    disc.position.y = -cmToM(p.dimensions_cm.height / 2) + 0.0005;
    disc.userData = { ...mesh.userData, helper: "bottom" };
    mesh.add(disc);
  }
  return mesh;
}

export function buildDesignGroup(spec: DesignSpec): THREE.Group {
  const g = new THREE.Group();
  g.name = `${spec.design_id}:${spec.recipe_type}`;
  for (const p of spec.parts) g.add(partMesh(p));
  g.userData = { designId: spec.design_id, specVersion: spec.spec_version, units: "m" };
  return g;
}

/** Axis-aligned bounds of the generated geometry, converted back to cm for verification. */
export function measureGroupCm(group: THREE.Object3D): { width: number; depth: number; height: number } {
  group.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(group);
  const s = new THREE.Vector3();
  box.getSize(s);
  const r = (v: number) => Math.round(v * 100 * 100) / 100;
  return { width: r(s.x), depth: r(s.z), height: r(s.y) };
}

export function disposeGroup(group: THREE.Object3D) {
  group.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.geometry) m.geometry.dispose();
    const mat = m.material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
    else mat?.dispose();
  });
}

/** Binary glTF export (GLB) of a design, preserving metre scale. */
export async function exportGlb(spec: DesignSpec): Promise<Blob> {
  const { GLTFExporter } = await import("three/examples/jsm/exporters/GLTFExporter.js");
  const group = buildDesignGroup(spec);
  // Physical materials with transmission are not portable; export standard equivalents.
  group.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.material && (m.material as THREE.MeshPhysicalMaterial).isMeshPhysicalMaterial) {
      const pm = m.material as THREE.MeshPhysicalMaterial;
      m.material = new THREE.MeshStandardMaterial({ color: pm.color, roughness: pm.roughness, metalness: pm.metalness,
        transparent: pm.transparent, opacity: pm.opacity, side: pm.side });
    }
  });
  const exporter = new GLTFExporter();
  const result = await exporter.parseAsync(group, { binary: true });
  disposeGroup(group);
  if (!(result instanceof ArrayBuffer)) throw new Error("GLB export failed");
  return new Blob([result], { type: "model/gltf-binary" });
}
