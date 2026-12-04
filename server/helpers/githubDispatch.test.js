"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  parsearDispatchUrl,
  armarCuerpoWebhook,
  urlRepoGithub,
} = require("./githubDispatch");

const URL_VALIDA =
  "https://api.github.com/repos/DathaPlus/landing-web/actions/workflows/deploy.yml/dispatches";

describe("parsearDispatchUrl", () => {
  it("URL github válida → owner y repo", () => {
    assert.deepEqual(parsearDispatchUrl(URL_VALIDA), {
      owner: "DathaPlus",
      repo: "landing-web",
    });
  });

  it("tolera espacios y barra final", () => {
    assert.deepEqual(parsearDispatchUrl(`  ${URL_VALIDA}/  `), {
      owner: "DathaPlus",
      repo: "landing-web",
    });
  });

  it("URL no github → null (se mantiene body histórico)", () => {
    assert.equal(parsearDispatchUrl("https://hooks.example.com/deploy"), null);
    assert.equal(parsearDispatchUrl("https://github.com/DathaPlus/landing-web"), null);
  });

  it("URL github mal formada → null", () => {
    assert.equal(
      parsearDispatchUrl("https://api.github.com/repos/DathaPlus/landing-web"),
      null,
    );
    assert.equal(
      parsearDispatchUrl(
        "https://api.github.com/repos/DathaPlus/landing-web/actions/workflows/dispatches",
      ),
      null,
    );
    assert.equal(
      parsearDispatchUrl(
        "https://api.github.com/repos/DathaPlus/actions/workflows/x/dispatches",
      ),
      null,
    );
    assert.equal(parsearDispatchUrl("no es url"), null);
    assert.equal(parsearDispatchUrl(""), null);
    assert.equal(parsearDispatchUrl(undefined), null);
  });
});

describe("armarCuerpoWebhook", () => {
  it("con una rama de workflow configurada, usa los inputs por defecto de esa rama", () => {
    assert.deepEqual(
      armarCuerpoWebhook({ owner: "o", repo: "r" }, undefined, "release/noviembre-2026"),
      { ref: "release/noviembre-2026" }
    );
  });

  it("sin dispatch (URL no github) → { ref: auto }", () => {
    assert.deepEqual(armarCuerpoWebhook(null), { ref: "auto" });
  });

  it("con dispatch de GitHub → ref = default_branch e inputs.ref = auto", () => {
    assert.deepEqual(armarCuerpoWebhook({ owner: "o", repo: "r" }, "main"), {
      ref: "main",
      inputs: { ref: "auto" },
    });
    assert.deepEqual(armarCuerpoWebhook({ owner: "o", repo: "r" }, "develop"), {
      ref: "develop",
      inputs: { ref: "auto" },
    });
  });
});

describe("urlRepoGithub", () => {
  it("arma el GET a /repos/{owner}/{repo}", () => {
    assert.equal(
      urlRepoGithub({ owner: "DathaPlus", repo: "landing-web" }),
      "https://api.github.com/repos/DathaPlus/landing-web",
    );
  });
});
