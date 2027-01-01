/** Everything the stand-ins remember. A test reads it through /state and steers it through /control. */
export const state = {
  db: {
    projects: [],
    messages: [],
    agency_tasks: [],
    payment_events: [],
    project_files: [],
    scope_acceptances: [],
    site_versions: [],
    change_requests: [],
    site_acceptances: [],
    usage_counters: [],
    retention_runs: [],
    access_links: [],
  },
  /** Counters of the count_usage function, by key. */
  counters: {},
  /** Status of each Stripe Checkout session, by id. */
  sessions: {},
  lastCheckout: '',
  refunds: [],
  mails: [],
  /** Prompts of the agents that make a site. */
  prompts: [],
  host: { sites: {}, deploys: {}, files: {}, calls: [] },
  published: [],
  lastFiles: {},
  /** Web sites that were opened by the link check. */
  visited: [],
  slowBuilds: 0,
  failedMessages: 0,
};

/** What goes wrong or slow, set by a test. */
export const controls = {
  /** What Stripe lists as its latest events, newest first. */
  stripeEvents: [],
  noRefundPermission: false,
  refundNeedsApproval: false,
  /** The Netlify teams of the token. */
  teams: ['test-team'],
  /** The larger Gemini model says that it is overloaded, for this many requests. */
  busyModel: 0,
  /** The backup model is down. */
  backupDown: false,
  /** One request that fails: 'netlify', 'refund' or for example 'PATCH projects'. */
  failNext: '',
  /** Saving a message that contains this text fails once. */
  failMessage: '',
  /** Milliseconds that the next chat answer, speed check or list of files takes. */
  slowChat: 0,
  slowSpeedCheck: 0,
  slowFiles: 0,
  /** The next build takes 4 seconds. */
  slowBuild: 0,
  /** Every page scores too low. */
  speedFails: 0,
  clientLinkDead: 0,
  alreadyRefunded: 0,
  /** Emails to clients fail with this status. */
  mailStatus: 0,
  /** A preview address that answers 503, and those that no longer exist. */
  hostDown: '',
  hostsGone: [],
};

/** Reads a control and switches it off again. */
export const once = (name) => {
  const value = controls[name];
  controls[name] = typeof value === 'number' ? 0 : '';
  return value;
};
