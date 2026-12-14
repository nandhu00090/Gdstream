// Build-time only. Metro receives only Firebase's two client-side settings.
const fs = require('node:fs');
const path = require('node:path');
const {createHash, randomUUID} = require('node:crypto');
const {parseEnv} = require('node:util');

const root = path.resolve(__dirname, '..');
const envFile = path.join(root, '.env');
const required = Object.keys(parseEnv(fs.readFileSync(path.join(root, '.env.example'), 'utf8')));
const firebase = ['FIREBASE_API_KEY', 'FIREBASE_PROJECT_ID'];

function validate(config, names) {
  const missing = names.filter(name => !config[name]?.trim());
  if (missing.length) throw new Error('Missing build configuration: ' + missing.join(', '));
}

function read(names) {
  const values = fs.existsSync(envFile) ? parseEnv(fs.readFileSync(envFile, 'utf8')) : {};
  validate(values, names);
  return values;
}

function writePrivate(file, data) {
  const bytes = Buffer.from(data);
  if (fs.existsSync(file) && fs.readFileSync(file).equals(bytes)) return;
  fs.mkdirSync(path.dirname(file), {recursive: true, mode: 0o700});
  const temp = file + '.' + randomUUID() + '.tmp';
  try {
    fs.writeFileSync(temp, bytes, {mode: 0o600, flag: 'wx'});
    fs.renameSync(temp, file);
  } finally {
    fs.rmSync(temp, {force: true});
  }
}

function envFromActions() {
  validate(process.env, required);
  const lines = required.map(name => {
    const value = process.env[name];
    // Quote for Node's dotenv reader; never evaluate the result as shell code.
    const quote = ["'", '"', '`'].find(q => !value.includes(q));
    if (!quote) throw new Error('Cannot quote ' + name + ' in .env');
    return name + '=' + quote + value + quote;
  });
  const content = lines.join('\n') + '\n';
  const parsed = parseEnv(content);
  for (const name of required) {
    if (parsed[name] !== process.env[name]) throw new Error('Invalid .env encoding for ' + name);
  }
  writePrivate(envFile, content);
}

function writeFirebase() {
  const values = read(firebase);
  writePrivate(path.join(root, 'src/auth/firebaseConfig.js'),
    firebase.map(name => 'export const ' + name + ' = ' + JSON.stringify(values[name]) + ';').join('\n') + '\n');
}

function writeAndroid() {
  const config = read(required);
  const output = path.join(root, '.onyx-build');
  writePrivate(path.join(output, 'firebase.json'), JSON.stringify(Object.fromEntries(
    ['FIREBASE_PROJECT_ID', 'FIREBASE_ANDROID_APP_ID', 'FIREBASE_ANDROID_API_KEY'].map(name => [name, config[name]]))));
  const slots = ['WORKER_BASE_URL', 'WORKER_SHIELD_TOKEN']
    .map(name => Buffer.from(config[name], 'utf8'));
  const mask = createHash('sha256').update(Buffer.concat(slots)).digest();
  const array = (name, bytes) => 'static constexpr uint8_t ' + name + '[] = {' + bytes.join(',') + '};';
  const header = [array('K_MASK', mask)];
  slots.forEach((slot, index) => {
    const encoded = slot.map((value, i) => ((value ^ mask[i % mask.length]) + i * 7) & 255);
    header.push(array('V_' + 'AB'[index], encoded));
  });
  header.push('static constexpr size_t MAX_SLOT_BYTES = ' + Math.max(...slots.map(s => s.length)) + ';');
  writePrivate(path.join(output, 'vault_config.h'), header.join('\n') + '\n');

  const signing = {};
  for (const type of ['debug', 'release']) {
    const prefix = 'ANDROID_' + type.toUpperCase() + '_';
    const encoded = config[prefix + 'KEYSTORE_BASE64'];
    const bytes = Buffer.from(encoded, 'base64');
    if (!bytes.length || bytes.toString('base64') !== encoded) throw new Error('Invalid ' + prefix + 'KEYSTORE_BASE64');
    writePrivate(path.join(output, type + '.keystore'), bytes);
    signing[type] = {storePassword: config[prefix + 'STORE_PASSWORD'], keyAlias: config[prefix + 'KEY_ALIAS'],
      keyPassword: config[prefix + 'KEY_PASSWORD']};
  }
  writePrivate(path.join(output, 'signing.json'), JSON.stringify(signing));
}

module.exports = {writeFirebase};
if (require.main === module) {
  switch (process.argv[2]) {
    case 'from-actions': envFromActions(); break;
    case 'android': writeAndroid(); break;
    default: throw new Error('Expected from-actions or android');
  }
}
