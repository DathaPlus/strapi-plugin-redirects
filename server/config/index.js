'use strict';

module.exports = {
  default: { workflowDispatchRef: '' },
  validator(config) {
    if (typeof config.workflowDispatchRef !== 'string') {
      throw new TypeError('workflowDispatchRef must be a string');
    }
  },
};