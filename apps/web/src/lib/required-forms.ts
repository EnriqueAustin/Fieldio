export interface RequiredFormTemplate {
    name: string;
    active?: boolean;
    schema?: { requiredForCompletion?: boolean; requiredForJobTemplateIds?: string[] } | null;
}

/** Forms that block completing a job of this type. Mirrors isRequiredForJob in the API's form-schema. */
export const requiredFormNames = (forms: RequiredFormTemplate[], jobTemplateId: string): string[] =>
    forms
        .filter((form) => {
            if (form.active === false || !form.schema?.requiredForCompletion) return false;
            const scoped = form.schema.requiredForJobTemplateIds ?? [];
            return scoped.length === 0 || scoped.includes(jobTemplateId);
        })
        .map((form) => form.name);
