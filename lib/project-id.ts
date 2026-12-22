const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export const isProjectId = (value: unknown): value is string => typeof value === 'string' && UUID.test(value);
