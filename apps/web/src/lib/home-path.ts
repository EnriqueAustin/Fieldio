/** The signed-in home. "/" is the public website. */
export const HOME_PATH = "/home";

export const homeJobPath = (jobId: string) => `${HOME_PATH}?job=${encodeURIComponent(jobId)}`;

/** Notifications stored before the website took over "/" still say "/" or "/?job=<id>". */
export const appPath = (url: string) => (/^\/(?=$|\?)/.test(url) ? HOME_PATH + url.slice(1) : url);
