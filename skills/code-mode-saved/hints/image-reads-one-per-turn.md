# Hint: image reads — ONE per turn (image-gc evicts batched results)
When multiple `read` image results arrive in one turn, image-gc evicts all but ~2
("stale screenshot evicted"). Retrying the same path in a later batch fails again.
Working form: read images ONE per turn (or montage several small pages into one
image with ImageMagick when per-image detail can be lower). Re-render/copy to a new
path if a specific file must be re-read.
Verified: example-catalog WP1 visual pass (2026-12-07).
