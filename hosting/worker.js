import {application, initialState} from "../deployment.js";
import {hostedOwner} from "./owner.js";
import {assets} from "./assets.generated.js";

const objectName = "templates.json";

function libraryBucket(bucket) {
  return {
    async read() {
      const object = await bucket.get(objectName);
      if (!object) return {state: initialState, etag: null};
      return {state: await object.json(), etag: object.etag};
    },
    async save(current, state) {
      const onlyIf = current.etag ? {etagMatches: current.etag} : {etagDoesNotMatch: "*"};
      return Boolean(await bucket.put(objectName, JSON.stringify(state), {
        onlyIf, httpMetadata: {contentType: "application/json"},
      }));
    },
  };
}

export default {
  fetch(request, env) {
    return application({
      auth: hostedOwner(env.HISTORY_OWNER_HASH, env.HISTORY_SESSION_SECRET),
      storage: libraryBucket(env.BUCKET),
      readAsset: file => assets[file],
      secure: true,
      pages: true,
    })(request);
  },
};
