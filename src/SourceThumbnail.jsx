import { useState } from "react";
import { sourceImageCandidates } from "./sourcePresentation.js";
import ResearchIcon from "./ResearchIcon.jsx";

/** A provider thumbnail can depict a journal or another edition. Editorial
 * artwork has a separate label and is never passed to record or citation code. */
export default function SourceThumbnail({ source, illustration }) {
  const [failedUrls, setFailedUrls] = useState([]);
  const [loadedUrl, setLoadedUrl] = useState("");
  const image = sourceImageCandidates(source).find(candidate => !failedUrls.includes(candidate.url));
  const loaded = image && loadedUrl === image.url;
  const failed = () => setFailedUrls(urls => urls.includes(image.url) ? urls : [...urls, image.url]);
  const cover = image && <img className="provider-image" key={image.url} src={image.url} alt=""
    width="80" height="108" decoding="async" loading="lazy" referrerPolicy="no-referrer"
    onError={failed} onLoad={event => {
      if (event.currentTarget.naturalWidth < 8 || event.currentTarget.naturalHeight < 8) failed();
      else setLoadedUrl(image.url);
    }} />;
  if (illustration) {
    return <span className={`preview-art${loaded ? " has-cover" : ""}`} title={loaded ? image.description : "Navigator illustration, separate from the source"}>
      {!loaded && <img width="600" height="240" className="preview-illustration" src={`/illustrations/${illustration}.svg`} alt="" />}
      {cover}
      <span className="preview-art-label"><ResearchIcon name="image" />{loaded ? image.label : "Illustration"}</span>
    </span>;
  }
  return image ? <figure className={`source-thumbnail ${loaded ? "is-loaded" : "is-loading"}`} title={image.description}>
    {cover}
  </figure> : null;
}
