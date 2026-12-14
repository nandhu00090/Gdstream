// Run before staging. Never echo a matching line, value or credential-bearing URL.
const fs = require('node:fs');
const path = require('node:path');

const rules = {
  oauth: /(?:\b(?:GOCSPX-|AIza|ya29\.|1\/\/)[\w.-]{12,}|\.apps\.googleusercontent\.com)/,
  privateKey: /-----BEGIN (?:RSA |EC )?PRIVATE KEY-----/,
  jwt: /\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]+/,
  hex: /\b[a-f0-9]{32,}\b/i,
  auth: /\b(?:Bearer|Basic)\s+[\w.+/=-]{10,}/i,
  credentials: /https?:\/\/[^/\s:@]+:[^/\s@]+@/i,
  literal: /\b(?:[a-z]+_)*(?:client_?id|client_?secret|refresh_?tokens?|access_?token|api_?key|private_?key|read_token|base_key|shield_token|secret|password|pass|user|service_?accounts?|roots?|root_ids|allowed_uids|project_id)\b["']?\s*[:=]\s*\[?\s*["'\x60][^"'\x60\s]/i,
  query: /[?&](?:api_key|access_token|refresh_token|token)=[\w.-]{16,}/i,
  entropy: /["'\x60][a-zA-Z0-9_+/-]{40,}={0,2}["'\x60]/,
};

function scan(dir = __dirname) {
  const findings = [];
  for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      findings.push(...scan(file));
      continue;
    }
    if (!entry.isFile() || /^(?:\.env|\.dev\.vars)|\.(?:pem|p12|jks|key|keystore)$/i.test(entry.name)) {
      findings.push('Unexpected file or symlink');
      continue;
    }
    // The provisioned KV namespace ID is public routing configuration.
    const raw = fs.readFileSync(file, 'utf8');
    const text = path.relative(__dirname, file) === 'movies-and-series/wrangler.toml'
      ? raw.replace(/^id = "725a777915614183(?:ae09d13f3fe462fa)"$/m, '') : raw;
    for (const [name, pattern] of Object.entries(rules)) {
      const match = pattern.exec(text);
      if (match) findings.push(path.relative(__dirname, file) + ':' +
        text.slice(0, match.index).split('\n').length + ' (' + name + ')');
    }
  }
  return findings;
}

if (require.main === module) {
  const findings = scan();
  if (findings.length) {
    console.error('Worker secret scan failed', findings);
    process.exitCode = 1;
  } else console.log('Worker secret scan passed');
}
module.exports = {scan, rules};
