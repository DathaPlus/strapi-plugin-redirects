const pluginId = require('../helpers/pluginId');
const { validateRedirect } = require('../helpers/redirectValidationHelper');
const { enmascararHeaders, fusionarHeaders, validarUrlWebhook, mismoOrigen } = require('../helpers/webhookHeaders');
const {
  parsearDispatchUrl,
  armarCuerpoWebhook,
  urlRepoGithub,
} = require('../helpers/githubDispatch');

/** Lazy: permite `require('./strapi-server.js')` sin instalar peer de Strapi. */
function getApplicationError() {
  return require('@strapi/utils').errors.ApplicationError;
}

/**
 * POST al webhook con el body ya armado (no recibe rama suelta).
 * @param {string} url
 * @param {Record<string, string>} headers
 * @param {object} body
 */
const sendWebhookRequest = async (url, headers, body) => {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30000); // 30s timeout

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers,
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
      // No seguir redirecciones: los headers (token) solo van al destino configurado; un 3xx es error.
      redirect: 'manual',
    });

    clearTimeout(timeout);

    const responseHeaders = Object.fromEntries(response.headers.entries());
    const status = response.status;
    const statusText = response.statusText;

    if (status < 200 || status >= 300) {
      const errorText = await response.text();
      throw new (getApplicationError())('Webhook returned non-2xx status', {
        status,
        details: { type: 'WEBHOOK_NON_2XX', body: errorText },
      });
    }

    return { status, statusText, headers: responseHeaders };
  } catch (error) {
    clearTimeout(timeout);

    if (error.name === 'AbortError') {
        throw new (getApplicationError())('Webhook request timeout', {
          status: 408,
          details: { type: 'WEBHOOK_TIMEOUT' },
        });
    }

    throw new (getApplicationError())(`Webhook request failed: ${error.message}`, {
      status: 500,
      details: { type: 'WEBHOOK_REQUEST_FAILED', originalError: error.message },
    });
  }
};

/**
 * GET a la API de repos de GitHub para leer default_branch.
 * Mismos headers, timeout 30s y redirect manual que el POST del webhook.
 * @param {{ owner: string, repo: string }} dispatch
 * @param {Record<string, string>} headers
 * @returns {Promise<string>}
 */
const obtenerDefaultBranch = async (dispatch, headers) => {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30000);

  try {
    const response = await fetch(urlRepoGithub(dispatch), {
      method: 'GET',
      headers,
      signal: controller.signal,
      redirect: 'manual',
    });

    if (response.status < 200 || response.status >= 300) {
      const errorText = await response.text();
      throw new (getApplicationError())(
        `No se pudo obtener la rama por defecto del repo ${dispatch.owner}/${dispatch.repo}`,
        {
          status: response.status,
          details: { type: 'WEBHOOK_DEFAULT_BRANCH', body: errorText },
        },
      );
    }

    const data = await response.json();
    const branch = data && typeof data.default_branch === 'string' ? data.default_branch.trim() : '';
    if (!branch) {
      throw new (getApplicationError())(
        `El repo ${dispatch.owner}/${dispatch.repo} no devolvió default_branch`,
        {
          status: 502,
          details: { type: 'WEBHOOK_DEFAULT_BRANCH' },
        },
      );
    }
    return branch;
  } catch (error) {
    if (error instanceof getApplicationError()) throw error;

    if (error.name === 'AbortError') {
      throw new (getApplicationError())('Timeout al obtener la rama por defecto de GitHub', {
        status: 408,
        details: { type: 'WEBHOOK_DEFAULT_BRANCH' },
      });
    }

    throw new (getApplicationError())(
      `No se pudo obtener la rama por defecto: ${error.message}`,
      {
        status: 500,
        details: { type: 'WEBHOOK_DEFAULT_BRANCH', originalError: error.message },
      },
    );
  } finally {
    clearTimeout(timeout);
  }
};

module.exports = ({ strapi }) => ({
  /**
   * Find a single redirect
   * 
   * @param {*} id 
   * @returns 
   */
  findOne: async (id) => {
    const results = await strapi.entityService.findOne('plugin::redirects.redirect', id);

    return results;
  },

  /**
   * Find all redirects
   * 
   * @returns 
   */
  findAll: async (params = {}) => {
    // Destructure and set default values for sort, filters, and handle pagination using start and limit
    const {
      sort = 'id:desc', // Default sorting order
      filters = {},
      pagination = {}
    } = params;
  
    // Calculate start (offset) based on page and pageSize (or limit)
    let start = 0;
    const limit = parseInt(pagination.pageSize, 10) || 10; // Default limit
    if (pagination.page) {
      start = (parseInt(pagination.page, 10) - 1) * limit;
    }
  
    // Fetch the redirects with filters, sort, and calculated start and limit
    const redirects = await strapi.entityService.findMany('plugin::redirects.redirect', {
      sort,
      start,
      limit,
      filters,
    });
  
    // Calculate the total number of redirects matching the filters (without pagination limit)
    const total = await strapi.entityService.count('plugin::redirects.redirect', { filters });
  
    return {
      redirects,
      total,
    };
  },

  /**
   * Create a redirect
   * 
   * @param {Object} params 
   * @returns 
   */
  create: async ({ body }) => {
    const validity = await validateRedirect(body);

    if (!validity.ok) {
      throw new (getApplicationError())(validity.errorMessage, validity.details);
    }

    const results = await strapi.entityService.create('plugin::redirects.redirect', body);

    return results;
  },

  /**
   * Update a redirect
   * 
   * @param {Number} id 
   * @param {Object} body 
   * @returns 
   */
  update: async (id, { body }) => {
    const validity = await validateRedirect({ ...body, id }, true);

    if (!validity.ok) {
      throw new (getApplicationError())(validity.errorMessage, validity.details);
    }

    const results = await strapi.entityService.update('plugin::redirects.redirect', id, body);

    return results;
  },

  /**
   * Delete a redirect
   * 
   * @param {Number} id 
   * @returns Redirect Object
   */
  delete: async (id) => {
    const results = await strapi.entityService.delete('plugin::redirects.redirect', id);

    return results;
  },

  /**
   * Import redirects
   * 
   * @param {Object} body 
   * @returns 
   */
  import: async ({ body }) => {
    const importResults = [];
    for (const row of body.data) {
  
      // Skip processing for rows already marked as INVALID in the parsing phase
      if (row.status === 'INVALID') {
        importResults.push(row); // Include these rows in the importResults to report back as skipped due to validation failures
        continue;
      }
  
      try {
        // Since the row passed initial CSV parsing validation, proceed with database-specific validation
        const validity = await validateRedirect({ data: row }, false);
  
        if (!validity.ok) {
          // If further validation fails (e.g., against database entries), mark as INVALID with detailed reasons
          importResults.push({ ...row, status: 'INVALID', reason: validity.errorMessage, details: validity.details });
          continue;
        }
  
        let operationResult;
        // As validateRedirect ensures the row is valid for import, directly create or update without re-checking for duplicates
        const existingRedirects = await strapi.entityService.findMany('plugin::redirects.redirect', {
          filters: { from: row.from }
        });
  
        if (existingRedirects.length > 0) {
          // Update the existing redirect if it's considered valid for an update
          const existingRedirect = existingRedirects[0];
          operationResult = await strapi.entityService.update('plugin::redirects.redirect', existingRedirect.id, { data: row });
          importResults.push({ ...operationResult, status: 'UPDATED', details: { type: 'UPDATED' } });
        } else {
          // Create a new redirect if no valid duplicates are found in the database
          operationResult = await strapi.entityService.create('plugin::redirects.redirect', { data: row });
          importResults.push({ ...operationResult, status: 'CREATED', details: { type: 'CREATED' } });
        }
      } catch (e) {
        console.error('error during import operation', e);
        importResults.push({ ...row, status: 'ERROR', error: e.message });
      }
    }
  
    return importResults;
  }
  ,
    /**
     * Save webhook configuration (POST)
     */
  saveWebhook: async (body) => {
    const { url, headers } = body || {};

    // ✅ Validar que se hayan enviado parámetros
    if (!url && !headers) {
      throw new (getApplicationError())(
        "No se obtuvieron parámetros para realizar las configuraciones",
        {
          status: 400,
          details: { type: "MISSING_PARAMETERS" },
        }
      );
    }

    // ✅ Validar que la URL no esté vacía ni sea inválida
    if (!url || typeof url !== "string" || !url.trim()) {
      throw new (getApplicationError())("Webhook URL es requerida", {
        status: 400,
        details: { type: "INVALID_WEBHOOK_URL" },
      });
    }
    try {
      validarUrlWebhook(url);
    } catch (e) {
      throw new (getApplicationError())(e.message, {
        status: 400,
        details: { type: "INVALID_WEBHOOK_URL" },
      });
    }

    // ✅ Validar headers (si existen)
    let parsedHeaders = [];
    try {
      if (headers) {
        parsedHeaders = Array.isArray(headers)
                  ? headers
                  : JSON.parse(headers); // permite string JSON o array
      }
    } catch (e) {
      throw new (getApplicationError())("Formato de headers inválido", {
        status: 400,
        details: { type: "INVALID_HEADERS_FORMAT" },
      });
    }

    // ✅ Guardar configuración en el store (los headers enmascarados conservan su valor guardado)
    try {
      const store = strapi.store({ type: "plugin", name: "redirects" });
      const guardada = (await store.get({ key: "webhookConfig" })) || {};
      let headersFinales;
      try {
        headersFinales = fusionarHeaders(parsedHeaders, guardada.headers, {
          mismoDestino: mismoOrigen(url.trim(), guardada.url),
        });
      } catch (e) {
        throw new (getApplicationError())(e.message, {
          status: 400,
          details: { type: "MASKED_HEADER_WITHOUT_VALUE" },
        });
      }
      const config = { url: url.trim(), headers: headersFinales };
      await store.set({ key: "webhookConfig", value: config });

      return { ok: true, message: "Configuración del webhook guardada correctamente" };
    } catch (e) {
      if (e instanceof getApplicationError()) throw e;
      throw new (getApplicationError())("Error al guardar configuración del webhook", {
        status: 500,
        details: { type: "STORE_SAVE_ERROR", originalError: e.message },
      });
    }
  },
  /**
   * Get webhook configuration (GET)
   */
  getWebhookConfig: async () => {
    try {
      const store = strapi.store({ type: "plugin", name: "redirects" });
      const config = await store.get({ key: "webhookConfig" });

      if (!config) {
        throw new (getApplicationError())("No hay configuración guardada", {
          status: 404,
          details: { type: "CONFIG_NOT_FOUND" },
        });
      }

      return { ...config, headers: enmascararHeaders(config.headers) };
    } catch (e) {
      if (e instanceof getApplicationError()) throw e;
      throw new (getApplicationError())("Error al obtener configuración del webhook", {
        status: 500,
        details: { type: "STORE_GET_ERROR", originalError: e.message },
      });
    }
  },
  /**
   * Execute configured webhook
   */
  executeWebhook: async () => {
    const store = strapi.store({ type: 'plugin', name: 'redirects' });
    const config = (await store.get({ key: 'webhookConfig' })) || {};
    
    const url = config.url ? config.url.trim() : '';
    const headersList = Array.isArray(config.headers) ? config.headers : [];
    if (!url) {
      throw new (getApplicationError())('Webhook URL not configured', { 
        status: 400,
        details: { type: 'WEBHOOK_NOT_CONFIGURED' }
      });
    }

    try {
      validarUrlWebhook(url);
    } catch (e) {
      throw new (getApplicationError())(e.message, {
        status: 400,
        details: { type: 'INVALID_WEBHOOK_URL' }
      });
    }

    const headersObj = headersList.reduce((acc, cur) => {
      if (cur && cur.key && cur.key.trim()) {
        acc[cur.key.trim()] = cur.value || '';
      }
      return acc;
    }, {});

    try {
      const dispatch = parsearDispatchUrl(url);
      let cuerpo;
      if (dispatch) {
        const workflowDispatchRef = strapi.plugin(pluginId).config('workflowDispatchRef').trim();
        const defaultBranch = workflowDispatchRef
          ? undefined
          : await obtenerDefaultBranch(dispatch, headersObj);
        cuerpo = armarCuerpoWebhook(dispatch, defaultBranch, workflowDispatchRef);
      } else {
        cuerpo = armarCuerpoWebhook(null);
      }

      const result = await sendWebhookRequest(url, headersObj, cuerpo);
      return { ok: true, result };
    } catch (error) {
      if (error instanceof getApplicationError()) throw error;

      throw new (getApplicationError())(`Failed to execute webhook: ${error.message}`, {
        status: 500,
        details: { type: 'WEBHOOK_EXECUTION_FAILED', originalError: error.message },
      });
    }
  }
});
