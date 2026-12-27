import assert from 'assert';

import { AttendanceRow, listEnd, peopleOf } from '../../../src/services/attendanceLists/people';

const START = Date.UTC(2026, 9, 5, 8);
const at = (minutes: number): number => START + Math.round(minutes * 60_000);
const over = { lastSeenAt: at(90), endedAt: at(90) };
const row = (name: string, joined: number, left?: number, account?: Partial<AttendanceRow>): AttendanceRow =>
	({ name, joinedAt: at(joined), leftAt: left === undefined ? null : at(left), userId: null, ...account });
const kate = { userId: 7, accountName: 'Kate Miller', email: 'kate@example.edu' };
const stays = (rows: AttendanceRow[], list = over, now = at(200)) =>
	peopleOf(rows, list, now).map((p) => [ p.name, ...p.stays.map(({ joinedAt, leftAt }) => [ (joinedAt - START) / 60_000, leftAt === null ? null : (leftAt - START) / 60_000 ]) ]);

describe('people of an attendance list', () => {
	it('lists the stays of a signed-in person under one entry, whatever name they used', () => {
		const [ person, ...others ] = peopleOf([ row('Kate', 0, 20, kate), row('Katie M', 45, 90, kate) ], over, at(200));

		assert.deepStrictEqual(others, []);
		assert.deepStrictEqual(person, {
			name: 'Katie M',
			guest: false,
			accountName: 'Kate Miller',
			email: 'kate@example.edu',
			stays: [ { joinedAt: at(0), leftAt: at(20) }, { joinedAt: at(45), leftAt: at(90) } ],
			seconds: 65 * 60
		});
	});

	it('does not show an absence of up to a minute', () => {
		assert.deepStrictEqual(stays([ row('Kate', 0, 20, kate), row('Kate', 21, 90, kate) ]), [ [ 'Kate', [ 0, 90 ] ] ]);
		assert.deepStrictEqual(stays([ row('Kate', 0, 20, kate), row('Kate', 21.5, 90, kate) ]), [ [ 'Kate', [ 0, 20 ], [ 21.5, 90 ] ] ]);
	});

	it('counts two devices at the same time once', () => {
		const [ person ] = peopleOf([ row('Kate', 0, 90, kate), row('Kate phone', 10, 30, kate) ], over, at(200));

		assert.strictEqual(person.seconds, 90 * 60);
		assert.strictEqual(person.stays.length, 1);
	});

	it('joins a guest who came back under the same name, also when the old connection lingers for a moment', () => {
		assert.deepStrictEqual(stays([ row('Tom', 0, 20), row('tom', 30, 90) ]), [ [ 'tom', [ 0, 20 ], [ 30, 90 ] ] ]);
		assert.deepStrictEqual(stays([ row('Tom', 0, 20.5), row('Tom', 20, 90) ]), [ [ 'Tom', [ 0, 90 ] ] ]);
	});

	it('keeps two guests of the same name who were there together apart', () => {
		assert.deepStrictEqual(stays([ row('Guest', 0, 90), row('Guest', 5, 90) ]), [ [ 'Guest', [ 0, 90 ] ], [ 'Guest', [ 5, 90 ] ] ]);
	});

	it('never joins a guest with an account of the same name', () => {
		const people = peopleOf([ row('Kate Miller', 0, 20), row('Kate Miller', 30, 90, kate) ], over, at(200));

		assert.deepStrictEqual(people.map(({ guest, email }) => [ guest, email ]), [ [ true, null ], [ false, 'kate@example.edu' ] ]);
	});

	it('shows someone who is still there without an end, and counts their time up to now', () => {
		const running = { lastSeenAt: at(29), endedAt: null };
		const [ person ] = peopleOf([ row('Kate', 0, undefined, kate) ], running, at(30));

		assert.deepStrictEqual(person.stays, [ { joinedAt: at(0), leftAt: null } ]);
		assert.strictEqual(person.seconds, 30 * 60);
	});

	it('ends a stay nobody reported the end of with the meeting, or with the last report when the room server went away', () => {
		assert.deepStrictEqual(stays([ row('Kate', 0, undefined, kate) ]), [ [ 'Kate', [ 0, 90 ] ] ]);
		assert.deepStrictEqual(stays([ row('Kate', 0, undefined, kate) ], { lastSeenAt: at(40), endedAt: null } as never, at(60)), [ [ 'Kate', [ 0, 40 ] ] ]);
	});

	it('takes the numbers as strings, as Postgres gives them', () => {
		const [ person ] = peopleOf([ { ...row('Kate', 0, 1), ...kate, userId: '7', joinedAt: String(at(0)), leftAt: String(at(1)) } ], over, at(200));

		assert.deepStrictEqual(person.stays, [ { joinedAt: at(0), leftAt: at(1) } ]);
		assert.strictEqual(listEnd({ lastSeenAt: String(at(1)), endedAt: String(at(2)) }, at(3)), at(2));
	});
});
