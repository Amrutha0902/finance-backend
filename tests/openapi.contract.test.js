const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

require("./helpers");
const app = require("../src/app");
const routes = require("../src/routes");
const spec = require("../src/config/openapi.json");

function implementedOperations() {
  const ops = new Set();
  const add = (path, route) => {
    const openapiPath = path.replace(/:([A-Za-z_]+)/g, "{$1}").replace(/\/$/, "") || "/";
    for (const method of Object.keys(route.methods)) ops.add(`${method.toUpperCase()} ${openapiPath}`);
  };
  for (const [mount, router] of Object.entries(routes.mounts)) {
    for (const layer of router.stack) if (layer.route) add(`/api${mount}${layer.route.path}`, layer.route);
  }
  for (const layer of app._router.stack) {
    if (layer.route && !layer.route.path.startsWith("/api-docs")) add(layer.route.path, layer.route);
  }
  return ops;
}

function documentedOperations() {
  const ops = new Set();
  for (const [path, item] of Object.entries(spec.paths)) {
    for (const method of Object.keys(item)) {
      if (["get", "post", "put", "patch", "delete"].includes(method)) ops.add(`${method.toUpperCase()} ${path}`);
    }
  }
  return ops;
}

describe("OpenAPI contract", () => {
  it("documents every implemented route", () => {
    const missing = [...implementedOperations()].filter((op) => !documentedOperations().has(op));
    assert.deepEqual(missing, []);
  });

  it("documents no route that does not exist", () => {
    const extra = [...documentedOperations()].filter((op) => !implementedOperations().has(op));
    assert.deepEqual(extra, []);
  });

  it("resolves every $ref to an existing component", () => {
    const refs = JSON.stringify(spec).match(/"\$ref":"#\/components\/[^"]+"/g) || [];
    for (const ref of refs) {
      const path = ref.slice(10, -1).split("/");
      let node = spec;
      for (const part of path) node = node && node[part];
      assert.ok(node, `unresolved ${ref}`);
    }
  });

  it("declares bearer authentication and does not persist secrets in examples", () => {
    assert.equal(spec.components.securitySchemes.bearerAuth.scheme, "bearer");
    const text = JSON.stringify(spec);
    assert.doesNotMatch(text, /admin123|analyst123|viewer123/);
    assert.doesNotMatch(text, /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/, "no real-looking JWTs in examples");
  });
});
