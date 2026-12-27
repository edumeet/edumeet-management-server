export const REPORT_OVERDUE_MS = 15 * 60_000;
export const SHORT_GAP_MS = 60_000;

type Time = number | string;

export interface ListTimes {
	lastSeenAt: Time;
	endedAt?: Time | null;
}

export interface AttendanceRow {
	userId?: Time | null;
	name: string;
	accountName?: string | null;
	email?: string | null;
	joinedAt: Time;
	leftAt?: Time | null;
}

export interface Stay {
	joinedAt: number;
	leftAt: number | null;
}

export interface AttendancePerson {
	name: string;
	guest: boolean;
	accountName: string | null;
	email: string | null;
	stays: Stay[];
	seconds: number;
}

interface Group {
	last: AttendanceRow;
	stays: Stay[];
}

export const listEnd = (list: ListTimes, now: number): number | null => {
	if (list.endedAt !== null && list.endedAt !== undefined) return Number(list.endedAt);

	const lastSeenAt = Number(list.lastSeenAt);

	return now - lastSeenAt > REPORT_OVERDUE_MS ? lastSeenAt : null;
};

const mergeStays = (stays: Stay[]): Stay[] => {
	const merged: Stay[] = [];

	for (const stay of stays) {
		const last = merged[merged.length - 1];

		if (last && (last.leftAt === null || stay.joinedAt - last.leftAt <= SHORT_GAP_MS))
			last.leftAt = last.leftAt === null || stay.leftAt === null ? null : Math.max(last.leftAt, stay.leftAt);
		else
			merged.push({ ...stay });
	}

	return merged;
};

const cameBack = (group: Group, stay: Stay): boolean =>
	group.stays.every(({ leftAt }) => leftAt !== null && leftAt - SHORT_GAP_MS <= stay.joinedAt);

export const peopleOf = (rows: AttendanceRow[], list: ListTimes, now: number): AttendancePerson[] => {
	const end = listEnd(list, now);
	const people: Group[] = [];
	const accounts = new Map<string, Group>();
	const guests = new Map<string, Group[]>();

	for (const row of [ ...rows ].sort((a, b) => Number(a.joinedAt) - Number(b.joinedAt))) {
		const joinedAt = Number(row.joinedAt);
		const leftAt = row.leftAt === null || row.leftAt === undefined ? end : Number(row.leftAt);
		const stay: Stay = { joinedAt, leftAt: leftAt === null ? null : Math.max(joinedAt, leftAt) };
		const guest = row.userId === null || row.userId === undefined;
		const guestName = row.name.toLowerCase();
		const known = guest
			? guests.get(guestName)?.find((group) => cameBack(group, stay))
			: accounts.get(String(row.userId));

		if (known) {
			known.last = row;
			known.stays.push(stay);
			continue;
		}

		const group: Group = { last: row, stays: [ stay ] };

		people.push(group);
		if (guest) guests.set(guestName, [ ...guests.get(guestName) ?? [], group ]);
		else accounts.set(String(row.userId), group);
	}

	return people.map(({ last, stays }) => {
		const merged = mergeStays(stays);

		return {
			name: last.name,
			guest: last.userId === null || last.userId === undefined,
			accountName: last.accountName ?? null,
			email: last.email ?? null,
			stays: merged,
			seconds: Math.round(merged.reduce((sum, { joinedAt, leftAt }) => sum + Math.max(0, (leftAt ?? now) - joinedAt), 0) / 1000)
		};
	});
};
