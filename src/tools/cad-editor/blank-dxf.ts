import { AcDbDatabase } from "@mlightcad/data-model";

const FALLBACK_MINIMAL_DXF = [
  "0",
  "SECTION",
  "2",
  "HEADER",
  "9",
  "$ACADVER",
  "1",
  "AC1027",
  "9",
  "$INSUNITS",
  "70",
  "4",
  "9",
  "$MEASUREMENT",
  "70",
  "1",
  "0",
  "ENDSEC",
  "0",
  "SECTION",
  "2",
  "ENTITIES",
  "0",
  "ENDSEC",
  "0",
  "EOF",
  "",
].join("\n");

/**
 * Generates a valid blank ISO DXF string offline without fetching remote templates.
 */
export function createBlankDxfString(): string {
  try {
    const db = new AcDbDatabase();
    db.createDefaultData();
    const out = db.dxfOut(undefined, 6);
    if (typeof out === "string" && out.trim().length > 0) {
      return out;
    }
  } catch {
    // Fall back to minimal DXF
  }
  return FALLBACK_MINIMAL_DXF;
}

export function createBlankDxfBytes(): Uint8Array {
  return new TextEncoder().encode(createBlankDxfString());
}

/**
 * Serializes an active AcDbDatabase instance to UTF-8 DXF string and bytes.
 */
export function serializeDatabaseToDxf(db: AcDbDatabase): {
  text: string;
  bytes: Uint8Array;
} {
  const out = db.dxfOut(undefined, 6);
  if (typeof out === "string") {
    return {
      text: out,
      bytes: new TextEncoder().encode(out),
    };
  }
  const bytes = new Uint8Array(out);
  return {
    text: new TextDecoder("utf-8").decode(bytes),
    bytes,
  };
}

/**
 * Counts entities in model space and layers in the given AcDbDatabase.
 */
export function inspectDatabaseStats(db: AcDbDatabase): {
  entityCount: number;
  layerCount: number;
} {
  let entityCount = 0;
  let layerCount = 0;
  try {
    const modelSpace = db.tables.blockTable.modelSpace;
    const it = modelSpace.newIterator();
    for (const _ of it) {
      entityCount++;
    }
  } catch {
    // ignore
  }
  try {
    const layerIt = db.tables.layerTable.newIterator();
    for (const _ of layerIt) {
      layerCount++;
    }
  } catch {
    // ignore
  }
  return { entityCount, layerCount };
}
