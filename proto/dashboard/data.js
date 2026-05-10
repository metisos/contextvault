// Context Vault demo data

window.CV_DATA = {
  // Organization (replaces "project") — Context Vault scales from a 1-person
  // startup to a 10,000-person enterprise. The org is the top container.
  org: {
    id: 'acme',
    name: 'Acme Corp',
    plan: 'Team',
    members: 142,
  },
  // Other orgs in the picker (so the org switcher feels real)
  orgs: [
    { id: 'acme',     name: 'Acme Corp',  plan: 'Team',       members: 142 },
    { id: 'globex',   name: 'Globex',     plan: 'Free',       members: 8   },
    { id: 'initech',  name: 'Initech',    plan: 'Enterprise', members: 1830 },
  ],
  // Departments (formerly "domains") — colored, countable, and the main
  // axis the sidebar pivots on
  domains: [
    { id: 'engineering', label: 'Engineering', color: '#0ea5e9' },
    { id: 'sales',       label: 'Sales',       color: '#22c55e' },
    { id: 'product',     label: 'Product',     color: '#a855f7' },
    { id: 'compliance',  label: 'Compliance',  color: '#ef4444' },
    { id: 'legal',       label: 'Legal',       color: '#f59e0b' },
    { id: 'exec',        label: 'Executive',   color: '#06b6d4' },
    { id: 'hr',          label: 'People',      color: '#ec4899' },
  ],

  edgeTypes: {
    'informed-by':         { color: '#0ea5e9' },
    'implements':          { color: '#22c55e' },
    'includes':            { color: '#a855f7' },
    'flagged-for-review':  { color: '#ef4444', dashed: true },
    'references':          { color: '#f59e0b' },
    'depends-on':          { color: '#06b6d4' },
    'cites':               { color: '#ec4899' },
  },

  // Folder tree per department. Folders give Files view its hierarchy.
  // Path format: "<deptId>/<folder>/<subfolder>" — the leading dept slot is
  // always the dept id, never literal "engineering" elsewhere in the code.
  folders: [
    // engineering
    { dept: 'engineering', path: 'engineering/postmortems' },
    { dept: 'engineering', path: 'engineering/decisions'   },
    { dept: 'engineering', path: 'engineering/design-docs' },
    { dept: 'engineering', path: 'engineering/runbooks'    },
    // sales
    { dept: 'sales',       path: 'sales/calls'             },
    { dept: 'sales',       path: 'sales/calls/q4'          },
    { dept: 'sales',       path: 'sales/decks'             },
    { dept: 'sales',       path: 'sales/playbooks'         },
    // product
    { dept: 'product',     path: 'product/roadmaps'        },
    { dept: 'product',     path: 'product/requests'        },
    { dept: 'product',     path: 'product/specs'           },
    // compliance
    { dept: 'compliance',  path: 'compliance/flags'        },
    { dept: 'compliance',  path: 'compliance/policies'     },
    // legal
    { dept: 'legal',       path: 'legal/contracts'         },
    { dept: 'legal',       path: 'legal/contracts/customer'},
    { dept: 'legal',       path: 'legal/contracts/vendor'  },
    // exec
    { dept: 'exec',        path: 'exec/briefs'             },
    { dept: 'exec',        path: 'exec/board'              },
    // hr / people
    { dept: 'hr',          path: 'hr/onboarding'           },
    { dept: 'hr',          path: 'hr/policies'             },
  ],

  artifacts: [
    { id: 'q3-postmortem',         uri: 'ctx://acme/engineering/postmortems/q3-postmortem',     title: 'Q3 Auth Outage Postmortem',     domain: 'engineering', folder: 'engineering/postmortems',     ext: 'md',   author: 'sarah.chen',         version: 3,  size: '4.2 KB', updated: '2m ago',  updatedAt: '10:40' },
    { id: 'adr-007-auth',          uri: 'ctx://acme/engineering/decisions/adr-007-auth',        title: 'ADR-007: Auth Token Rotation',  domain: 'engineering', folder: 'engineering/decisions',       ext: 'md',   author: 'sarah.chen',         version: 1,  size: '2.1 KB', updated: '1d ago',  updatedAt: 'yesterday' },
    { id: 'design-token-refresh',  uri: 'ctx://acme/engineering/design-docs/design-token-refresh', title: 'Token Refresh Design Doc',   domain: 'engineering', folder: 'engineering/design-docs',     ext: 'md',   author: 'james.wu',           version: 5,  size: '8.7 KB', updated: '4h ago',  updatedAt: '06:42' },
    { id: 'call-acme-q4',          uri: 'ctx://acme/sales/calls/q4/call-acme-q4',               title: 'Acme Corp Q4 Call Notes',       domain: 'sales',       folder: 'sales/calls/q4',              ext: 'md',   author: 'mike.ross',          version: 1,  size: '1.8 KB', updated: '3h ago',  updatedAt: '07:42' },
    { id: 'call-globex-q4',        uri: 'ctx://acme/sales/calls/q4/call-globex-q4',             title: 'Globex Q4 Call Notes',          domain: 'sales',       folder: 'sales/calls/q4',              ext: 'md',   author: 'mike.ross',          version: 1,  size: '2.3 KB', updated: '5h ago',  updatedAt: '05:42' },
    { id: 'off-price-deck',        uri: 'ctx://acme/sales/decks/off-price-deck',                title: 'Q4 Pricing Deck (Draft)',       domain: 'sales',       folder: 'sales/decks',                 ext: 'pdf',  author: 'mike.ross',          version: 2,  size: '3.1 KB', updated: '1h ago',  updatedAt: '09:42' },
    { id: 'roadmap-q4',            uri: 'ctx://acme/product/roadmaps/roadmap-q4',               title: 'Q4 Product Roadmap',            domain: 'product',     folder: 'product/roadmaps',            ext: 'md',   author: 'lisa.park',          version: 7,  size: '5.4 KB', updated: '2d ago',  updatedAt: '2d ago' },
    { id: 'feature-req-token',     uri: 'ctx://acme/product/requests/feature-req-token',        title: 'Feature Request: Token Refresh', domain: 'product',    folder: 'product/requests',            ext: 'md',   author: 'sales-summary-bot',  version: 1,  size: '1.2 KB', updated: '6h ago',  updatedAt: '04:42' },
    { id: 'flag-pricing',          uri: 'ctx://acme/compliance/flags/flag-pricing',             title: 'FLAG: Unapproved Pricing Language', domain: 'compliance', folder: 'compliance/flags',         ext: 'md',   author: 'compliance-scan-bot', version: 1, size: '0.8 KB', updated: '45m ago', updatedAt: '09:57' },
    { id: 'contract-acme',         uri: 'ctx://acme/legal/contracts/customer/contract-acme',    title: 'Acme Corp MSA v2',              domain: 'legal',       folder: 'legal/contracts/customer',    ext: 'pdf',  author: 'diana.cole',         version: 4,  size: '124 KB', updated: '1w ago',  updatedAt: '1w ago' },
    { id: 'q4-brief',              uri: 'ctx://acme/exec/briefs/q4-brief',                      title: 'Q4 Auth Story Executive Brief', domain: 'exec',        folder: 'exec/briefs',                 ext: 'md',   author: 'metis-chat-agent',   version: 1,  size: '2.9 KB', updated: '20m ago', updatedAt: '10:22' },
    { id: 'onboard-packet',        uri: 'ctx://acme/hr/onboarding/onboard-packet',              title: 'Engineering Onboarding Packet', domain: 'hr',          folder: 'hr/onboarding',               ext: 'pdf',  author: 'anna.lee',           version: 12, size: '6.8 KB', updated: '3d ago',  updatedAt: '3d ago' },
  ],

  edges: [
    { source: 'adr-007-auth',         type: 'informed-by',        target: 'q3-postmortem' },
    { source: 'design-token-refresh', type: 'implements',         target: 'adr-007-auth' },
    { source: 'feature-req-token',    type: 'informed-by',        target: 'call-acme-q4' },
    { source: 'feature-req-token',    type: 'informed-by',        target: 'call-globex-q4' },
    { source: 'roadmap-q4',           type: 'includes',           target: 'feature-req-token' },
    { source: 'flag-pricing',         type: 'flagged-for-review', target: 'off-price-deck' },
    { source: 'q4-brief',             type: 'informed-by',        target: 'q3-postmortem' },
    { source: 'q4-brief',             type: 'informed-by',        target: 'call-acme-q4' },
    { source: 'q4-brief',             type: 'informed-by',        target: 'roadmap-q4' },
    { source: 'q3-postmortem',        type: 'references',         target: 'contract-acme' },
    { source: 'roadmap-q4',           type: 'depends-on',         target: 'design-token-refresh' },
    { source: 'onboard-packet',       type: 'cites',              target: 'adr-007-auth' },
  ],

  operators: [
    { id: 'compliance-scan-bot', class: 'compliance', status: 'active', watch: 'sales/**',         lastAction: 'Flagged off-price-deck',        lastActionTime: '45m ago', actions: 23 },
    { id: 'metis-chat-agent',    class: 'assistant',  status: 'active', watch: '**',               lastAction: 'Wrote q4-brief',                lastActionTime: '20m ago', actions: 156 },
    { id: 'sales-summary-bot',   class: 'summarizer', status: 'active', watch: 'sales/**',         lastAction: 'Created feature-req-token',     lastActionTime: '6h ago',  actions: 41 },
    { id: 'extraction-bot',      class: 'extraction', status: 'idle',   watch: '**/uploads/**',    lastAction: 'Extracted contract-acme text',  lastActionTime: '1w ago',  actions: 12 },
  ],

  provenance: [
    { time: '10:42:18', actor: 'metis-chat-agent',    op: 'write', uri: 'exec/q4-brief',                  fullUri: 'ctx://acme/exec/q4-brief',                  version: 1 },
    { time: '10:42:15', actor: 'metis-chat-agent',    op: 'read',  uri: 'engineering/q3-postmortem',      fullUri: 'ctx://acme/engineering/q3-postmortem',      version: 3 },
    { time: '10:42:14', actor: 'metis-chat-agent',    op: 'read',  uri: 'sales/call-acme-q4',             fullUri: 'ctx://acme/sales/call-acme-q4',             version: 1 },
    { time: '10:42:14', actor: 'metis-chat-agent',    op: 'read',  uri: 'product/roadmap-q4',             fullUri: 'ctx://acme/product/roadmap-q4',             version: 7 },
    { time: '10:17:33', actor: 'compliance-scan-bot', op: 'write', uri: 'compliance/flag-pricing',        fullUri: 'ctx://acme/compliance/flag-pricing',        version: 1 },
    { time: '10:17:30', actor: 'compliance-scan-bot', op: 'read',  uri: 'sales/off-price-deck',           fullUri: 'ctx://acme/sales/off-price-deck',           version: 2 },
    { time: '10:16:44', actor: 'mike.ross',           op: 'write', uri: 'sales/off-price-deck',           fullUri: 'ctx://acme/sales/off-price-deck',           version: 2 },
    { time: '09:58:02', actor: 'sarah.chen',          op: 'write', uri: 'engineering/q3-postmortem',      fullUri: 'ctx://acme/engineering/q3-postmortem',      version: 3 },
    { time: '09:31:17', actor: 'james.wu',            op: 'write', uri: 'engineering/design-token-refresh', fullUri: 'ctx://acme/engineering/design-token-refresh', version: 5 },
    { time: '09:12:55', actor: 'lisa.park',           op: 'read',  uri: 'product/feature-req-token',      fullUri: 'ctx://acme/product/feature-req-token',      version: 1 },
    { time: '08:44:21', actor: 'mike.ross',           op: 'write', uri: 'sales/call-acme-q4',             fullUri: 'ctx://acme/sales/call-acme-q4',             version: 1 },
    { time: '08:30:00', actor: 'anna.lee',            op: 'read',  uri: 'hr/onboard-packet',              fullUri: 'ctx://acme/hr/onboard-packet',              version: 12 },
  ],
};

// Helper: detect AI agents (id contains -bot or -agent)
window.isAgent = (id) => /(-bot|-agent)$/.test(id) || /-bot-|-agent-/.test(id);
