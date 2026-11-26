import { describe, expect, it } from 'vitest';
import { isRequiredForJob } from '../src/modules/digital-forms/form-schema';

describe('isRequiredForJob (required forms scoped to job types)', () => {
    it('is never required when the flag is off', () => {
        expect(isRequiredForJob({ fields: [] }, 'jt-geyser')).toBe(false);
        expect(isRequiredForJob({ fields: [], requiredForJobTemplateIds: ['jt-geyser'] }, 'jt-geyser')).toBe(false);
    });

    it('applies to every job when no job types are listed (original behaviour)', () => {
        const schema = { fields: [], requiredForCompletion: true };
        expect(isRequiredForJob(schema, 'jt-geyser')).toBe(true);
        expect(isRequiredForJob(schema, null)).toBe(true);
        expect(isRequiredForJob({ ...schema, requiredForJobTemplateIds: [] }, 'jt-tap')).toBe(true);
    });

    it('only applies to the listed job types once scoped', () => {
        const schema = { fields: [], requiredForCompletion: true, requiredForJobTemplateIds: ['jt-geyser', 'jt-db'] };
        expect(isRequiredForJob(schema, 'jt-geyser')).toBe(true);
        expect(isRequiredForJob(schema, 'jt-tap')).toBe(false);
        // A job made without a template is not a scoped job type.
        expect(isRequiredForJob(schema, null)).toBe(false);
    });

    it('reads old or malformed stored schemas leniently', () => {
        expect(isRequiredForJob({ requiredForCompletion: true, fields: 'bad' }, 'x')).toBe(true);
        expect(isRequiredForJob(null, 'x')).toBe(false);
    });
});
