import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as affine from "@developmentseed/affine";
import type { ReprojectionFns } from "@developmentseed/raster-reproject";
import { RasterReprojector } from "@developmentseed/raster-reproject";
import proj4 from "proj4";
import type { PROJJSONDefinition } from "proj4/dist/lib/core";
import { describe, expect, it } from "vitest";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const FIXTURES_DIR = resolve(join(__dirname, "..", "..", "..", "fixtures"));

const EARTH_CIRCUMFERENCE = 2 * Math.PI * 6378137;

type FixtureJSON = {
  width: number;
  height: number;
  /** geotransform **may** be in GDAL ordering */
  geotransform: [number, number, number, number, number, number];
  reorderTransform?: boolean;
  projjson?: PROJJSONDefinition;
  wkt2: string;
};

// Note: this is copied from deck.gl-geotiff
function fromAffine(
  geotransform: [number, number, number, number, number, number],
): {
  forwardTransform: (x: number, y: number) => [number, number];
  inverseTransform: (x: number, y: number) => [number, number];
} {
  const inverseGeotransform = affine.invert(geotransform);
  return {
    forwardTransform: (x: number, y: number) =>
      affine.apply(geotransform, x, y),
    inverseTransform: (x: number, y: number) =>
      affine.apply(inverseGeotransform, x, y),
  };
}

/**
 * Build reprojection functions that output deck.gl world coordinates
 * (Web Mercator normalized to [0, 512]), matching the COGLayer approach.
 */
function worldCoordReproject(
  sourceProjection: string | PROJJSONDefinition,
): Pick<ReprojectionFns, "forwardReproject" | "inverseReproject"> {
  const converter3857 = proj4(sourceProjection, "EPSG:3857");
  return {
    forwardReproject: (x: number, y: number): [number, number] => {
      const [mercX, mercY] = converter3857.forward<[number, number]>(
        [x, y],
        false,
      );
      return [
        (mercX / EARTH_CIRCUMFERENCE + 0.5) * 512,
        (mercY / EARTH_CIRCUMFERENCE + 0.5) * 512,
      ];
    },
    inverseReproject: (wx: number, wy: number): [number, number] => {
      const mercX = (wx / 512 - 0.5) * EARTH_CIRCUMFERENCE;
      const mercY = (wy / 512 - 0.5) * EARTH_CIRCUMFERENCE;
      return converter3857.inverse<[number, number]>([mercX, mercY], false);
    },
  };
}

function parseFixture(
  fixturePath: string,
  reproject?: Pick<ReprojectionFns, "forwardReproject" | "inverseReproject">,
): { reprojector: RasterReprojector; fns: ReprojectionFns } {
  const {
    width,
    height,
    geotransform,
    reorderTransform,
    projjson,
    wkt2,
  }: FixtureJSON = JSON.parse(readFileSync(fixturePath, "utf-8"));

  let affineGeotransform: [number, number, number, number, number, number] = [
    0, 0, 0, 0, 0, 0,
  ];
  if (reorderTransform === undefined || reorderTransform === true) {
    // Convert GDAL geotransform to affine package geotransform
    affineGeotransform = [
      geotransform[1], // a: pixel width
      geotransform[2], // b: row rotation
      geotransform[0], // c: x origin
      geotransform[4], // d: column rotation
      geotransform[5], // e: pixel height (usually negative)
      geotransform[3], // f: y origin
    ];
  } else {
    affineGeotransform = geotransform;
  }

  const { inverseTransform, forwardTransform } = fromAffine(affineGeotransform);

  if (!reproject) {
    const converter = proj4(projjson || wkt2, "EPSG:4326");
    reproject = {
      forwardReproject: (x: number, y: number) =>
        converter.forward<[number, number]>([x, y], false),
      inverseReproject: (x: number, y: number) =>
        converter.inverse<[number, number]>([x, y], false),
    };
  }

  const fns: ReprojectionFns = {
    forwardTransform,
    inverseTransform,
    ...reproject,
  };
  return { reprojector: new RasterReprojector(fns, width, height), fns };
}

function serializeMesh(reprojector: RasterReprojector) {
  const mesh = {
    indices: reprojector.triangles,
    positions: reprojector.exactOutputPositions,
    texCoords: reprojector.uvs,
  };
  return JSON.stringify(mesh);
}

describe("NAIP", () => {
  it("should generate reprojection mesh", () => {
    const baseFname = "m_4007307_sw_18_060_20220803";
    const fixturePath = join(FIXTURES_DIR, `${baseFname}.json`);
    const { reprojector } = parseFixture(fixturePath);
    reprojector.run(0.125);

    const meshJSON = serializeMesh(reprojector);
    const outputPath = join(FIXTURES_DIR, `${baseFname}.mesh.json`);
    writeFileSync(outputPath, meshJSON);
  });
});

describe("nz-imagery", () => {
  it("should generate reprojection mesh", () => {
    const baseFname = "linz_250-25_GeoTifv1-05";
    const fixturePath = join(FIXTURES_DIR, `${baseFname}.json`);

    console.time(`Create reprojector for ${baseFname}`);
    const { reprojector } = parseFixture(fixturePath);
    console.timeEnd(`Create reprojector for ${baseFname}`);

    console.time(`Run reprojector for ${baseFname}`);
    reprojector.run(0.125);
    console.timeEnd(`Run reprojector for ${baseFname}`);

    const meshJSON = serializeMesh(reprojector);
    const outputPath = join(FIXTURES_DIR, `${baseFname}.mesh.json`);
    writeFileSync(outputPath, meshJSON);
  });
});

describe("nlcd", () => {
  it("should generate reprojection mesh", () => {
    const baseFname = "Annual_NLCD_LndCov_2023_CU_C1V0";
    const fixturePath = join(FIXTURES_DIR, `${baseFname}.json`);

    console.time(`Create reprojector for ${baseFname}`);
    const { reprojector } = parseFixture(fixturePath);
    console.timeEnd(`Create reprojector for ${baseFname}`);

    console.time(`Run reprojector for ${baseFname}`);
    reprojector.run(2);
    console.timeEnd(`Run reprojector for ${baseFname}`);

    const meshJSON = serializeMesh(reprojector);
    const outputPath = join(FIXTURES_DIR, `${baseFname}.mesh.json`);
    writeFileSync(outputPath, meshJSON);
  });
});

describe("modis", () => {
  it("should generate reprojection mesh", () => {
    const baseFname = "MYD09A1.A2025169.h10v05.061.2025178160305";
    const fixturePath = join(FIXTURES_DIR, `${baseFname}.json`);

    console.time(`Create reprojector for ${baseFname}`);
    const { reprojector } = parseFixture(fixturePath);
    console.timeEnd(`Create reprojector for ${baseFname}`);

    console.time(`Run reprojector for ${baseFname}`);
    reprojector.run(0.125);
    console.timeEnd(`Run reprojector for ${baseFname}`);

    const meshJSON = serializeMesh(reprojector);
    const outputPath = join(FIXTURES_DIR, `${baseFname}.mesh.json`);
    writeFileSync(outputPath, meshJSON);
  });
});

describe("world-coordinate reprojection", () => {
  it("forwardToWorld and inverseFromWorld are exact inverses", () => {
    const fixturePath = join(
      FIXTURES_DIR,
      "m_4007307_sw_18_060_20220803.json",
    );
    const { projjson }: FixtureJSON = JSON.parse(
      readFileSync(fixturePath, "utf-8"),
    );
    const { fns } = parseFixture(
      fixturePath,
      worldCoordReproject(projjson!),
    );

    // Pick a point in the middle of the tile in source CRS
    const [srcX, srcY] = fns.forwardTransform(100, 100);
    const [wx, wy] = fns.forwardReproject(srcX, srcY);
    const [srcX2, srcY2] = fns.inverseReproject(wx, wy);

    expect(srcX2).toBeCloseTo(srcX, 6);
    expect(srcY2).toBeCloseTo(srcY, 6);
  });

  it("world coordinates are in [0, 512] range", () => {
    const fixturePath = join(
      FIXTURES_DIR,
      "m_4007307_sw_18_060_20220803.json",
    );
    const { projjson }: FixtureJSON = JSON.parse(
      readFileSync(fixturePath, "utf-8"),
    );
    const { fns } = parseFixture(
      fixturePath,
      worldCoordReproject(projjson!),
    );

    for (const [px, py] of [
      [0, 0],
      [100, 0],
      [0, 100],
      [100, 100],
    ]) {
      const [srcX, srcY] = fns.forwardTransform(px, py);
      const [wx, wy] = fns.forwardReproject(srcX, srcY);
      expect(wx).toBeGreaterThanOrEqual(0);
      expect(wx).toBeLessThanOrEqual(512);
      expect(wy).toBeGreaterThanOrEqual(0);
      expect(wy).toBeLessThanOrEqual(512);
    }
  });

  it("northern-hemisphere data produces world Y > 256", () => {
    // NAIP tile is in UTM zone 18N (northern hemisphere, ~40°N)
    // In deck.gl's Y-up world coordinates, Y > 256 means northern hemisphere
    const fixturePath = join(
      FIXTURES_DIR,
      "m_4007307_sw_18_060_20220803.json",
    );
    const { projjson }: FixtureJSON = JSON.parse(
      readFileSync(fixturePath, "utf-8"),
    );
    const { fns } = parseFixture(
      fixturePath,
      worldCoordReproject(projjson!),
    );

    const [srcX, srcY] = fns.forwardTransform(0, 0);
    const [, wy] = fns.forwardReproject(srcX, srcY);
    expect(wy).toBeGreaterThan(256);
  });

  it("southern-hemisphere data produces world Y < 256", () => {
    // CC11 fixture is New Zealand (NZGD2000 / NZTM2000, ~45°S)
    const fixturePath = join(FIXTURES_DIR, "CC11.json");
    const { projjson }: FixtureJSON = JSON.parse(
      readFileSync(fixturePath, "utf-8"),
    );
    const { fns } = parseFixture(
      fixturePath,
      worldCoordReproject(projjson!),
    );

    const [srcX, srcY] = fns.forwardTransform(0, 0);
    const [, wy] = fns.forwardReproject(srcX, srcY);
    expect(wy).toBeLessThan(256);
  });

  it("generates refined mesh with world-coordinate reprojection", () => {
    const fixturePath = join(
      FIXTURES_DIR,
      "m_4007307_sw_18_060_20220803.json",
    );
    const { projjson }: FixtureJSON = JSON.parse(
      readFileSync(fixturePath, "utf-8"),
    );
    const { reprojector } = parseFixture(
      fixturePath,
      worldCoordReproject(projjson!),
    );
    reprojector.run(0.125);

    // Should produce more than the initial 2 triangles
    const numTriangles = reprojector.triangles.length / 3;
    expect(numTriangles).toBeGreaterThan(2);

    // All output positions should be in valid world coordinate range
    for (let i = 0; i < reprojector.exactOutputPositions.length; i += 2) {
      const wx = reprojector.exactOutputPositions[i]!;
      const wy = reprojector.exactOutputPositions[i + 1]!;
      expect(wx).toBeGreaterThanOrEqual(0);
      expect(wx).toBeLessThanOrEqual(512);
      expect(wy).toBeGreaterThanOrEqual(0);
      expect(wy).toBeLessThanOrEqual(512);
    }
  });
});
