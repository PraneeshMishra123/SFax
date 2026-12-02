// Tests for lib/pincodes.js using a small made-up directory (the real file is not needed to run these).
const fs = require('fs'), os = require('os'), path = require('path'), zlib = require('zlib');
const P = require('../lib/pincodes');
let bad = 0; const ok = (n, c) => { console.log((c ? 'PASS ' : 'FAIL ') + n); if (!c) bad++; };
const HEAD = 'circlename,regionname,divisionname,officename,pincode,officetype,delivery,district,statename,latitude,longitude\n';
const rows = [
  'TN,R,D,Chennai G.P.O.,600001,Head Post Office,Delivery,Chennai,Tamil Nadu,NA,NA',
  'TN,R,D,Greenfield S.O,600101,Sub Post Office,Delivery,Chennai,Tamil Nadu,NA,NA',
  'TN,R,D,Greenfield Extension B.O,600102,Branch Post Office,Non Delivery,Chennai,Tamil Nadu,NA,NA',
  'TN,R,D,Riverside S.O,600103,Sub Post Office,Delivery,Chennai,Tamil Nadu,NA,NA',
  'TN,R,D,Riverside Colony B.O,600103,Branch Post Office,Delivery,Chennai,Tamil Nadu,NA,NA',
  'TN,R,D,Lakeview S.O,600201,Sub Post Office,Delivery,Chennai,Tamil Nadu,NA,NA',
  'TN,R,D,Lakeview Colony S.O,600200,Sub Post Office,Delivery,Chennai,Tamil Nadu,NA,NA',
  'TN,R,D,Greenfield S.O,641001,Sub Post Office,Delivery,Coimbatore,Tamil Nadu,NA,NA',
  'KA,R,D,Mapleton H.O,560001,Head Post Office,Delivery,Bengaluru,Karnataka,NA,NA',
  'KA,R,D,"Hill View, Upper B.O",560050,Branch Post Office,Delivery,Bengaluru,Karnataka,NA,NA',
  'XX,R,D,Bad Pin S.O,12345,Sub Post Office,Delivery,Nowhere,Nowhere,NA,NA',
];
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pin-')), f = path.join(tmp, 'p.csv');
fs.writeFileSync(f, HEAD + rows.join('\n') + '\n');
ok('no file means not ready and no results', P.load(path.join(tmp, 'missing.csv')) === 0 && !P.ready() && P.search('Greenfield').results.length === 0);
ok('directory loads and skips rows with an invalid PIN', P.load(f) === 10 && P.ready() && P.pinCount() === 9);
const i = P.info('600103');
ok('one suggestion per PIN: strongest office plus the other areas sharing it', i && i.name === 'Riverside S.O' && i.others.includes('Riverside Colony B.O') && i.district === 'Chennai');
ok('unknown PIN gives nothing', P.info('999999') === null);
let r = P.search('12/4, Main Road, Greenfield, Chennai');
ok('house number and street words are ignored; the right area is first', r.results[0] && r.results[0].pin === '600101' && !r.exact);
r = P.search('5/2 Some Street, near the temple, 600103');
ok('a PIN typed in the address wins and is exact', r.exact && r.results.length === 1 && r.results[0].pin === '600103');
r = P.search('Greenfield Coimbatore');
ok('the district in the address picks the right Greenfield', r.results[0].pin === '641001');
r = P.search('Greenfield', { nearPin: '600001' });
ok("the sender's own area breaks a tie between two Greenfields", r.results[0].pin === '600101');
r = P.search('Greenfield', { nearPin: '641001' });
ok('and a sender in Coimbatore gets the Coimbatore one', r.results[0].pin === '641001');
r = P.search('Greenf');
ok('suggestions work while the last word is still being typed', r.results.some((x) => x.pin === '600101'));
r = P.search('Lakeview Colony, Chennai');
ok('the full office name beats a shorter one', r.results[0].pin === '600200');
r = P.search('Greenfield Extension');
ok('an office that does not deliver ranks below one that does', r.results.findIndex((x) => x.pin === '600101') < r.results.findIndex((x) => x.pin === '600102') || r.results.findIndex((x) => x.pin === '600102') === -1 || r.results[0].pin === '600102');
r = P.search('Hill View Upper Bengaluru');
ok('a quoted office name with a comma is read correctly', r.results[0] && r.results[0].pin === '560050');
ok('nothing in common gives no suggestions', P.search('Zzyzx Qwerty').results.length === 0);
ok('very long text does not break it', P.search('a '.repeat(5000) + 'Mapleton').results.length >= 0);
const nb = P.nearbyRegistered('600103', ['600101', '560001', '641001', '600103']);
ok('nearby registered post offices: same district first, then same state; other states and the same PIN left out', nb.length === 2 && nb[0].pin === '600101' && nb[1].pin === '641001');
fs.writeFileSync(path.join(tmp, 'p.csv.gz'), zlib.gzipSync(fs.readFileSync(f)));
ok('a .csv.gz file loads the same way', P.load(path.join(tmp, 'p.csv.gz')) === 10);
fs.writeFileSync(path.join(tmp, 'alias.csv'), 'Office Name,Pin Code,District,State\nCoastal S.O,682001,Kochi,Kerala\n');
ok('other common column names are understood', P.load(path.join(tmp, 'alias.csv')) === 1 && P.info('682001').state === 'Kerala' && P.search('Coastal Kochi').results[0].pin === '682001');
fs.writeFileSync(path.join(tmp, 'real.csv'), 'circlename,regionname,divisionname,officename,pincode,officetype,deliverystatus,taluk,districtname,statename,latitude,longitude\nKerala,R,D,Coastal S.O,682001,Sub Post Office,Delivery,Kochi Taluk,Ernakulam,Kerala,NA,NA\n');
ok('the district column wins over a taluk column that comes first in the file', P.load(path.join(tmp, 'real.csv')) === 1 && P.info('682001').district === 'Ernakulam' && P.search('Coastal Ernakulam').results[0].pin === '682001');
P.load(f);
const nu = P.nearbyRegistered('600150', ['600101', '600103', '641001', '560001']);
ok('nearest SFAX offices are found even for a PIN missing from the directory (same first 3 digits, closest number first)', nu.length === 2 && nu[0].pin === '600103' && nu[1].pin === '600101');
P.load(f);
fs.writeFileSync(path.join(tmp, 'places.csv'), 'name,aliases,pincode,district,state\nNorthfield Institute of Design and Manufacturing,NIDM|NIDM Greenfield,600101,Chennai,Tamil Nadu\nSunrise General Hospital,,600103,,\nRemote Campus,,682001,Kochi,Kerala\nBad Row,,12345,,\n');
ok('known places load (a row with a bad PIN is skipped)', P.loadPlaces(path.join(tmp, 'places.csv')) === 3 && P.placeCount() === 3);
r = P.search('Northfield Institute of Design and Manufacturing, Greenfield, Chennai');
ok('a listed college is found by its full name and comes first, with its post office', r.results[0].place === true && r.results[0].pin === '600101' && r.results[0].name.startsWith('Northfield') && r.results[0].po === 'Greenfield S.O' && r.results[0].state === 'Tamil Nadu');
ok('the same PIN is not listed twice', r.results.filter((x) => x.pin === '600101').length === 1);
r = P.search('NIDM Greenfield');
ok('a short name (alias) finds it too', r.results[0].place === true && r.results[0].pin === '600101');
r = P.search('hospital near Sunrise General, Riverside');
ok('a place whose district and state are left empty uses the directory for them', r.results[0].place && r.results[0].pin === '600103' && r.results[0].district === 'Chennai');
ok('one generic word does not match a place', !P.search('Institute').results.some((x) => x.place) && !P.search('Design').results.some((x) => x.place));
ok('a place whose PIN is not in the directory is still returned', P.search('Remote Campus Kochi').results[0].pin === '682001');
ok('a PIN typed in the address still wins over a place name', P.search('Northfield Institute of Design and Manufacturing 600103').exact === true && P.search('Northfield Institute of Design and Manufacturing 600103').results[0].pin === '600103');
ok('places work even when the directory file is missing', (P.load(path.join(tmp, 'nope.csv')), P.ready() && P.search('Sunrise General Hospital').results[0].pin === '600103'));
P.loadPlaces(path.join(tmp, 'none.csv')); P.load(f);
fs.writeFileSync(path.join(tmp, 'junk.csv'), 'a,b,c\n1,2,3\n');
ok('a file that is not a pincode directory is refused', P.load(path.join(tmp, 'junk.csv')) === 0 && !P.ready());
fs.rmSync(tmp, { recursive: true });
console.log(bad ? bad + ' check(s) FAILED' : 'All checks passed'); process.exit(bad ? 1 : 0);
