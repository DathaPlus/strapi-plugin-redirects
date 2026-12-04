"use strict";

/**
 * Detecta si la URL es un workflow_dispatch de la API de GitHub y extrae owner/repo.
 * Forma esperada:
 *   https://api.github.com/repos/<owner>/<repo>/actions/workflows/<workflow>/dispatches
 *
 * @param {string} url
 * @returns {{ owner: string, repo: string } | null}
 */
function parsearDispatchUrl(url) {
  let u;
  try {
    u = new URL(String(url ?? "").trim());
  } catch {
    return null;
  }

  if (u.protocol !== "https:" || u.hostname !== "api.github.com") {
    return null;
  }

  // /repos/<owner>/<repo>/actions/workflows/<workflow>/dispatches
  const partes = u.pathname.replace(/\/+$/, "").split("/").filter(Boolean);
  if (
    partes.length !== 7 ||
    partes[0] !== "repos" ||
    partes[3] !== "actions" ||
    partes[4] !== "workflows" ||
    partes[6] !== "dispatches"
  ) {
    return null;
  }

  const owner = partes[1];
  const repo = partes[2];
  const workflow = partes[5];
  if (!owner || !repo || !workflow) {
    return null;
  }

  return { owner, repo };
}

/**
 * Body del POST de revalidate.
 * - URL de dispatch de GitHub: ref = rama por defecto del repo; inputs.ref = "auto"
 *   (el workflow del landing debe declarar `inputs.ref`).
 * - Cualquier otra URL: se mantiene el body histórico { ref: "auto" }.
 *
 * @param {{ owner: string, repo: string } | null} dispatch resultado de parsearDispatchUrl
 * @param {string} [defaultBranch] rama por defecto (obligatoria si dispatch no es null)
 * @param {string} [workflowDispatchRef] ref configurada en Strapi
 * @returns {{ ref: string, inputs?: { ref: string } }}
 */
function armarCuerpoWebhook(dispatch, defaultBranch, workflowDispatchRef) {
  if (!dispatch) {
    return { ref: "auto" };
  }
  if (workflowDispatchRef) {
    return { ref: workflowDispatchRef };
  }
  return {
    ref: defaultBranch,
    inputs: { ref: "auto" },
  };
}

/**
 * URL del GET a la API de repos para leer default_branch.
 * @param {{ owner: string, repo: string }} dispatch
 * @returns {string}
 */
function urlRepoGithub({ owner, repo }) {
  return `https://api.github.com/repos/${owner}/${repo}`;
}

module.exports = {
  parsearDispatchUrl,
  armarCuerpoWebhook,
  urlRepoGithub,
};
