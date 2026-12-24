export type JobTypeField = "title" | "description" | "priority";

export interface JobTypeDefaults {
    name: string;
    defaultDescription: string | null;
    defaultPriority: string | null;
}

export interface JobTypeFormValues {
    title: string;
    description: string;
    priority: string;
}

/**
 * What a job type fills in. A field the person has typed or picked themselves is
 * theirs and never replaced; the others follow the type, so switching types
 * swaps the earlier type's values rather than keeping them.
 */
export function jobTypeFill(
    current: JobTypeFormValues,
    touched: ReadonlySet<JobTypeField>,
    type: JobTypeDefaults
): JobTypeFormValues {
    return {
        title: touched.has("title") ? current.title : type.name,
        description: touched.has("description") ? current.description : type.defaultDescription ?? "",
        priority: touched.has("priority") ? current.priority : type.defaultPriority || current.priority,
    };
}
