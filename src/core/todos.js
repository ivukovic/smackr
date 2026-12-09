'use strict';
// Claude's todo list (TodoWrite or TaskCreate/TaskUpdate) — progress in the session header.
const { short } = require('./redact');

const TODO_ST = { pending: 'pending', in_progress: 'in_progress', completed: 'completed' };
function trackTodos(s, tool, p) {
  const i = p.tool_input || {};
  if (tool === 'TodoWrite' && Array.isArray(i.todos)) {
    s.todos = i.todos.slice(0, 40).map((x, k) => ({
      id: 't' + k,
      text: short(x.content || x.subject || '', 160),
      active: short(x.activeForm || '', 160),
      status: TODO_ST[x.status] || 'pending',
    }));
  } else if (tool === 'TaskCreate') {
    (s.pendingTasks || (s.pendingTasks = {}))[p.tool_use_id || 'x'] = {
      text: short(i.subject || i.description || '', 160),
      active: short(i.activeForm || '', 160),
    };
  } else if (tool === 'TaskUpdate' && i.taskId != null) {
    const l = s.todos || (s.todos = []);
    const it = l.find(x => x.id === 'T' + i.taskId);
    if (!it) return;
    if (i.status === 'deleted') {
      s.todos = l.filter(x => x !== it);
      return;
    }
    if (TODO_ST[i.status]) it.status = i.status;
    if (i.subject) it.text = short(i.subject, 160);
    if (i.activeForm) it.active = short(i.activeForm, 160);
  }
}
function taskCreated(s, p) {
  const pend = s.pendingTasks && s.pendingTasks[p.tool_use_id || 'x'];
  if (!pend) return;
  delete s.pendingTasks[p.tool_use_id || 'x'];
  const l = s.todos && s.todos.every(x => x.id[0] === 'T') ? s.todos : (s.todos = []);
  const id = p.radar_task_id ? 'T' + p.radar_task_id : 'T?' + (l.length + 1);
  if (!l.find(x => x.id === id)) l.push({ id, text: pend.text, active: pend.active, status: 'pending' });
  if (l.length > 40) l.splice(0, l.length - 40);
}
module.exports = { trackTodos, taskCreated };
