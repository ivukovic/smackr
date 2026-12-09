'use strict';
// Short description of a tool call for display (e.g. Bash → command, Edit → file) and error detection in the response.
function summarize(tool, input) {
  if (!input || typeof input !== 'object') return '';
  switch (tool) {
    case 'Bash':
    case 'PowerShell':
      return input.command;
    case 'Read':
    case 'Write':
    case 'Edit':
    case 'MultiEdit':
      return input.file_path;
    case 'NotebookEdit':
      return input.notebook_path;
    case 'Grep':
      return input.pattern + (input.path ? '  in ' + input.path : '');
    case 'Glob':
      return input.pattern;
    case 'WebFetch':
      return input.url;
    case 'WebSearch':
      return input.query;
    case 'Task':
    case 'Agent':
      return (input.subagent_type || 'agent') + ': ' + (input.description || '');
    case 'TodoWrite':
      return (input.todos || []).length + ' todos';
    default:
      try {
        return JSON.stringify(input);
      } catch {
        return '';
      }
  }
}
function isError(r) {
  if (!r || typeof r !== 'object') return false;
  return r.is_error === true || r.isError === true || r.success === false || (typeof r.error === 'string' && r.error.length > 0);
}

module.exports = { summarize, isError };
