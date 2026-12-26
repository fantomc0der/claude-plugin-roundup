import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import * as herdr from './herdr.mjs'
import * as manifest from './manifest.mjs'
import { resolveLayout } from './layout.mjs'
import { sameDir, toNative } from './paths.mjs'
import { CliError } from './errors.mjs'
import { sleep } from './clock.mjs'

export function teamEnv({ team, dir, lead, leadSessionId }) {
  const env = { ROUNDUP_TEAM: team, ROUNDUP_DIR: dir, ROUNDUP_LEAD: lead }
  if (leadSessionId) env.ROUNDUP_LEAD_SESSION_ID = leadSessionId
  return Object.entries(env).flatMap(([k, v]) => ['--env', `${k}=${v}`])
}

export function insideHerdr() {
  return process.env.HERDR_ENV === '1' && Boolean(process.env.HERDR_PANE_ID)
}

export function preflight() {
  const inside = insideHerdr()
  let clientVersion
  let server = { running: false }
  let liveAgentNames = []
  let error
  try {
    clientVersion = herdr.version()
    server = herdr.serverStatus()
    if (server.running) liveAgentNames = herdr.liveAgentNames()
  } catch (e) {
    error = { code: e.code ?? 'herdr_failed', message: e.message }
  }
  return {
    herdr: { clientVersion, serverVersion: server.serverVersion, running: server.running, error },
    insideHerdr: inside,
    workspaceId: process.env.HERDR_WORKSPACE_ID ?? null,
    tabId: process.env.HERDR_TAB_ID ?? null,
    paneId: process.env.HERDR_PANE_ID ?? null,
    liveAgentNames,
    teamsRoot: manifest.teamsRoot(),
    node: process.version,
    platform: process.platform,
  }
}

export function init({ team, lead, leadSessionId, layout = 'auto', defaultLayout = 'auto', size = 3, cwd, retention = 'auto', defaultRetention = 'auto' }) {
  if (!manifest.TEAM_RE.test(team)) throw new CliError('bad_team', `team slug '${team}' must match ${manifest.TEAM_RE}`)
  if (!lead) throw new CliError('usage', 'init needs --lead <your session name from ListAgents> so teammates know whom to report to', { exitCode: 2 })
  if (manifest.exists(team) && manifest.load(team).status === 'open') {
    throw new CliError('team_exists', `team '${team}' is already open`, { hint: `Run roundup close ${team} first, or pick another slug.` })
  }
  if (retention === 'auto') retention = defaultRetention
  if (!manifest.RETENTIONS.includes(retention)) throw new CliError('bad_retention', `retention must be one of ${manifest.RETENTIONS.join('|')}`)

  const inside = insideHerdr()
  const teamCwd = toNative(cwd || process.cwd())
  const resolved = resolveLayout({ requested: layout, configured: defaultLayout, insideHerdr: inside, size, retention, cwdDiffers: !sameDir(teamCwd, process.cwd()) })
  layout = resolved.layout

  let workspaceId = null
  let tabId = null
  let rootPaneId = null
  const created = { workspace: false, tab: false }
  const label = `team:${team}`
  const dir = manifest.teamDir(team)
  // The container's root pane goes to the first teammate, whose name is not known yet.
  // Team-level variables let the mod find that teammate in the manifest by its HERDR_PANE_ID.
  const envArgs = teamEnv({ team, dir, lead, leadSessionId })
  const createWorkspace = () => {
    const r = herdr.json(['workspace', 'create', '--cwd', teamCwd, '--label', label, ...envArgs, '--no-focus']).result
    workspaceId = r.workspace.workspace_id
    tabId = r.tab.tab_id
    rootPaneId = r.root_pane.pane_id
    created.workspace = true
  }
  if (layout === 'split') {
    workspaceId = process.env.HERDR_WORKSPACE_ID
    tabId = process.env.HERDR_TAB_ID
    rootPaneId = process.env.HERDR_PANE_ID
  } else if (layout === 'tab') {
    workspaceId = process.env.HERDR_WORKSPACE_ID || herdr.focusedWorkspace()
    if (!workspaceId) {
      createWorkspace()
      layout = 'workspace'
      resolved.note = 'no herdr workspace was open, so a new one was created'
    } else {
      const r = herdr.json(['tab', 'create', '--workspace', workspaceId, '--cwd', teamCwd, '--label', label, ...envArgs, '--no-focus']).result
      tabId = r.tab.tab_id
      rootPaneId = r.root_pane.pane_id
      created.tab = true
    }
  } else {
    createWorkspace()
  }

  mkdirSync(join(dir, 'briefs'), { recursive: true })
  mkdirSync(join(dir, 'shared'), { recursive: true })
  writeFileSync(join(dir, 'settings.json'), JSON.stringify({ crossSessionInbound: 'accept' }) + '\n')

  let herdrVersion
  try {
    herdrVersion = herdr.version()
  } catch {
    herdrVersion = null
  }

  return manifest.save(team, {
    team,
    version: 0,
    status: 'open',
    layout,
    layoutNote: resolved.note ?? null,
    retention,
    cwd: teamCwd,
    lead,
    leadSessionId: leadSessionId ?? null,
    dir,
    herdr: { workspaceId, tabId, rootPaneId, insideHerdr: inside, callerPaneId: process.env.HERDR_PANE_ID ?? null, version: herdrVersion },
    created,
    rootPaneUsed: false,
    teammates: [],
    released: [],
    createdAt: new Date().toISOString(),
    closedAt: null,
  })
}

// The live herdr agent that is a teammate, or undefined when its session is gone. herdr's agent name
// is an alias it clears when the agent exits or is replaced, and when a start gives up waiting, while
// the pane recorded at spawn keeps hosting the session, so the pane is matched first. The name covers
// a pane moved to another workspace, which changes its id and keeps the name. A row without a name,
// like the lead's own pane, can only ever match by pane.
export function locate(entry, agents = herdr.agentList()) {
  return agents.find(a => a.pane_id === entry.paneId) ?? agents.find(a => a.name === entry.name)
}

// What to hand herdr's agent commands for a teammate: the pane hosting it. A name the manifest does
// not hold, or a teammate that is not live, is passed as given so herdr's own error names it.
export function target(team, name) {
  const entry = manifest.findTeammate(manifest.load(team), name)
  return (entry && locate(entry)?.pane_id) || name
}

export function status(team) {
  const m = manifest.load(team)
  const agents = m.status === 'open' ? herdr.agentList() : []
  const teammates = m.teammates.map(t => {
    const live = locate(t, agents)
    return { ...t, paneId: live?.pane_id ?? t.paneId, state: live?.agent_status ?? 'gone' }
  })
  return {
    team: m.team,
    status: m.status,
    layout: m.layout,
    retention: m.retention,
    lead: m.lead,
    leadSessionId: m.leadSessionId,
    dir: m.dir,
    herdr: m.herdr,
    teammates,
    released: m.released.map(t => t.name),
  }
}

export async function release(team, name) {
  const m = manifest.load(team)
  const entry = manifest.findTeammate(m, name)
  if (!entry) throw new CliError('no_teammate', `no teammate '${name}' in team '${team}'`)
  // A typed /exit lets the session flush its transcript; closing the pane is what actually ends it.
  const live = locate(entry)
  const paneId = live?.pane_id ?? entry.paneId
  if (live) {
    herdr.json(['agent', 'prompt', paneId, '/exit'], { allowError: true })
    for (let i = 0; i < 10; i++) {
      if (!herdr.agentList().some(a => a.pane_id === paneId)) break
      await sleep(1)
    }
  }
  // The teammate's own tab goes with it unless its pane was moved out, into a tab the team did not create.
  const ownTab = m.layout === 'workspace' && entry.tabId && (live?.tab_id ?? entry.tabId) === entry.tabId
  const closed = ownTab ? herdr.json(['tab', 'close', entry.tabId], { allowError: true }) : undefined
  if (!closed || closed.error) herdr.json(['pane', 'close', paneId], { allowError: true })
  manifest.update(team, current => {
    const i = current.teammates.findIndex(t => t.name === name)
    if (i >= 0) {
      const [gone] = current.teammates.splice(i, 1)
      current.released.push({ ...gone, releasedAt: new Date().toISOString() })
    }
  })
  return status(team)
}

export async function close(team) {
  const m = manifest.load(team)
  for (const t of [...m.teammates]) await release(team, t.name)
  const after = manifest.load(team)
  if (after.status === 'open') {
    if (after.created.workspace) herdr.json(['workspace', 'close', after.herdr.workspaceId], { allowError: true })
    else if (after.created.tab) herdr.json(['tab', 'close', after.herdr.tabId], { allowError: true })
  }
  manifest.update(team, current => {
    current.status = 'closed'
    current.closedAt = new Date().toISOString()
  })
  return status(team)
}

export function relead(team, { lead, leadSessionId }) {
  if (!lead) throw new CliError('usage', 'relead needs --lead <session name>', { exitCode: 2 })
  manifest.update(team, m => {
    m.lead = lead
    if (leadSessionId !== undefined) m.leadSessionId = leadSessionId
  })
  return status(team)
}
