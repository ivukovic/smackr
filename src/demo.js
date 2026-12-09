'use strict';
// `smackr --demo`: scripted sample sessions for trying the UI and taking screenshots. Runs only in the throwaway data
// folder main.js sets up; the events go straight into the state (no hooks, no Claude Code, nothing on your system).
const fs = require('fs');
const path = require('path');
const C = require('./config');
const state = require('./core/state');
const approve = require('./control/approve');

function project(name) {
  const dir = path.join(C.DATA_DIR, 'projects', name);
  fs.mkdirSync(path.join(dir, '.git'), { recursive: true }); // a git root, so sessions group by project
  return dir;
}

function load() {
  approve.update({ enabled: true, waitSec: 1700 }); // questions and plans can be answered in the demo
  const shop = project('webshop'),
    api = project('bank-api'),
    app = project('mobile-app');
  const ev = (sid, cwd, hook_event_name, extra = {}) =>
    state.handle({ session_id: sid, cwd, hook_event_name, permission_mode: 'default', ...extra });
  const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');

  // a question for the wizard
  ev(id(1), app, 'UserPromptSubmit', { prompt: 'Move navigation to Expo Router' });
  ev(id(1), app, 'PreToolUse', {
    tool_name: 'AskUserQuestion',
    radar_req_id: approve.newId(),
    tool_input: {
      questions: [
        {
          question: 'Which navigation layout should I use?',
          header: 'Layout',
          multiSelect: false,
          options: [
            { label: 'Tabs', description: 'Bottom tabs with a stack in each' },
            { label: 'Drawer', description: 'Side menu, good for many screens' },
          ],
        },
        {
          question: 'What should I migrate in this step?',
          header: 'Scope',
          multiSelect: true,
          options: [{ label: 'Auth screens' }, { label: 'Settings' }, { label: 'Deep links' }],
        },
      ],
    },
  });

  // a plan waiting for approval
  ev(id(2), api, 'UserPromptSubmit', { prompt: 'Add rate limiting to the transfer endpoint', permission_mode: 'plan' });
  ev(id(2), api, 'PermissionRequest', {
    tool_name: 'ExitPlanMode',
    radar_req_id: approve.newId(),
    permission_mode: 'plan',
    tool_input: {
      plan: '# Plan: rate limiting\n\n1. Token bucket per account (Redis)\n2. 429 with `Retry-After`\n3. Tests for the limit and the reset',
    },
  });

  // two sessions in one checkout (conflict), one of them stuck in a loop
  ev(id(3), shop, 'UserPromptSubmit', { prompt: 'Fix the checkout tests', permission_mode: 'acceptEdits' });
  for (let i = 0; i < 4; i++)
    ev(id(3), shop, 'PreToolUse', { tool_name: 'Bash', tool_use_id: 'b' + i, tool_input: { command: 'npm test -- checkout' } });
  ev(id(4), shop, 'UserPromptSubmit', { prompt: 'Refactor the cart service' });
  ev(id(4), shop, 'PreToolUse', { tool_name: 'Edit', tool_use_id: 'e1', tool_input: { file_path: path.join(shop, 'src', 'cart.ts') } });

  // an API error and an auto mode block
  ev(id(5), api, 'UserPromptSubmit', { prompt: 'Clean up old build folders', permission_mode: 'auto' });
  ev(id(5), api, 'PreToolUse', {
    tool_name: 'Bash',
    tool_use_id: 'r1',
    tool_input: { command: 'rm -rf build dist' },
    permission_mode: 'auto',
  });
  ev(id(5), api, 'PermissionDenied', {
    tool_name: 'Bash',
    tool_use_id: 'r1',
    tool_input: { command: 'rm -rf build dist' },
    reason: '[Irreversible Local Destruction]',
    permission_mode: 'auto',
  });
  ev(id(5), api, 'StopFailure', { error: 'rate_limit', error_details: '429 Too Many Requests' });
}

module.exports = { load };
