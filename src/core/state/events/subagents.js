'use strict';
// Subagents: linking SubagentStart to the agent started by the Task tool, and their completion.
const { newAgent, setStatus, feed } = require('../store');
const { t } = require('../../../i18n');

/** @typedef {import('../../../types').Session} Session */
/** @typedef {import('../../../types').HookEvent} HookEvent */

const handlers = {
  /** @param {Session} s @param {HookEvent} p */
  SubagentStart(s, p) {
    const type = String(p.agent_type || 'subagent');
    // a subagent already announced by the Task tool but not yet linked to an agent_id
    const waiting = Object.values(s.agents).filter(x => x.pendingLink && x.status === 'working');
    const target = waiting.find(x => x.name === type) || waiting[0];
    if (target && p.agent_id) {
      target.pendingLink = false;
      s.alias[p.agent_id] = target.id;
    } else if (p.agent_id && !s.agents[p.agent_id]) {
      s.agents[p.agent_id] = newAgent(p.agent_id, type, 'main');
      setStatus(s.agents[p.agent_id], 'working');
    }
  },

  /** @param {Session} s @param {HookEvent} p */
  SubagentStop(s, p) {
    let a = p.agent_id ? s.agents[s.alias[p.agent_id] || p.agent_id] : null;
    // without agent_id: the oldest subagent still working
    if (!a)
      a = Object.values(s.agents)
        .filter(x => x.parent && x.status === 'working')
        .sort((x, y) => x.startedAt - y.startedAt)[0];
    if (!a) return;
    setStatus(a, 'done');
    a.tool = null;
    a.detail = t('done');
    feed(s, { kind: 'sub-done', agent: a.id, text: t('{name} finished', { name: a.name }) });
  },
};

module.exports = { handlers };
