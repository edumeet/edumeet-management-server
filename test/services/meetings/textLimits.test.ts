import assert from 'assert';

import {
	MEETING_DESCRIPTION_MAX_LENGTH,
	MEETING_TITLE_MAX_LENGTH,
	meetingDataValidator,
	meetingPatchValidator
} from '../../../src/services/meetings/meetings.schema';

const valid = async (data: Record<string, unknown>) => {
	try {
		await meetingPatchValidator(data);

		return true;
	} catch {
		return false;
	}
};

describe('meeting title and description length', () => {
	it('accepts a title as long as the column and refuses a longer one', async () => {
		assert.strictEqual(MEETING_TITLE_MAX_LENGTH, 255);
		assert.ok(await valid({ title: 'x'.repeat(MEETING_TITLE_MAX_LENGTH) }));
		assert.strictEqual(await valid({ title: 'x'.repeat(MEETING_TITLE_MAX_LENGTH + 1) }), false);
	});

	it('accepts a description up to the limit and refuses a longer one', async () => {
		assert.ok(await valid({ description: 'x'.repeat(MEETING_DESCRIPTION_MAX_LENGTH) }));
		assert.strictEqual(await valid({ description: 'x'.repeat(MEETING_DESCRIPTION_MAX_LENGTH + 1) }), false);
	});

	it('counts characters, not bytes', async () => {
		assert.ok(await valid({ title: 'ż'.repeat(MEETING_TITLE_MAX_LENGTH) }));
	});

	it('checks on create too', async () => {
		const meeting = { roomId: 1, title: 't', startsAt: Date.UTC(2026, 10, 10), endsAt: Date.UTC(2026, 10, 10, 1), timezone: 'UTC', locale: 'en' };

		await meetingDataValidator({ ...meeting, description: 'x'.repeat(MEETING_DESCRIPTION_MAX_LENGTH) });
		await assert.rejects(meetingDataValidator({ ...meeting, description: 'x'.repeat(MEETING_DESCRIPTION_MAX_LENGTH + 1) }));
		await assert.rejects(meetingDataValidator({ ...meeting, title: 'x'.repeat(MEETING_TITLE_MAX_LENGTH + 1) }));
	});
});
