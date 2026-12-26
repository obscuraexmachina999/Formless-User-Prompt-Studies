# Darkroom controlled publishing test: results

**Result: 48 of 48 checks passed** in one clean run (88 GitHub requests forwarded to this repository's
`darkroom-publish-test` branch, 0 blocked). Test started 2026-12-26T22:36:08Z.

## What was tested

The cleared Darkroom code (photo uploads on) of `obscuraexmachina999/the_users_room`, as a test copy on this branch.
Its owner-publishing module points only at this repository and branch. The site ran in Chromium (Playwright) and
was driven like the owner would: import, review, publish. Synthetic material only: three generated photographs
(two JPEG and a PNG) with planted fake metadata (camera make and model, GPS, date, artist, XMP creator, comments),
and placeholder notes.

1. **Photo publishing**: two photographs and a note in one publish; one commit holding `data/darkroom.json` and
   exactly the two photographs, at random asset names; records point at them.
2. **Metadata removal**: every committed photograph was downloaded from GitHub and inspected with exiftool:
   no camera, GPS, date, artist, XMP or comment data; JPEG, at most 1600 px.
3. **Draft preservation**: a rename made in another tab while the review was open stays as an unpublished draft
   change, and goes out with the next publish.
4. **Failed-upload recovery**: the photo upload was made to fail (HTTP 500): the owner is told, the branch does
   not move, the draft keeps the photograph, the review stays open, and publishing again succeeds.
5. **Conflict handling**: the archive changed on the branch while the review was open: publishing is refused,
   nothing is overwritten, the draft is kept; reviewing again merges both changes. A change to another file is
   built upon. A commit landing at the last moment makes GitHub refuse the branch update (not a fast-forward):
   nothing is published, and publishing again keeps both.
6. **Isolation**: every GitHub request was checked: only this repository, and for branch refs only
   `darkroom-publish-test`. Anything else would have been refused and listed. None was.

## One limitation, and why it is covered

This test environment's GitHub connection refuses REST writes to git data (blobs, trees, commits, refs) and allows
only `git push`. So the four write calls the page made were carried out with git, one to one (same content, same
tree, same parent), and the branch was updated with a real `git push` that is never forced: GitHub itself refuses
a push that is not a fast-forward, answered with the same 422 the REST API gives. All reads came from GitHub's REST
API. The REST write calls themselves are the same `commit()` path that already publishes photos in production:
`the_users_room` commit `b5ace28` (2026-12-19, "Owner update: shop.json + 7 photos", 240 to 290 KB each) was
made from the owner's browser through them.

## Production untouched

Every branch of `obscuraexmachina999/the_users_room` had the same commit before and after the test; no commit
landed there and no workflow ran during it. This repository's `main` is unchanged (`d3a71fe`).

## Every check

| | Check | Detail |
| --- | --- | --- |
| PASS | test copy: the owner module points only at the test repository and branch |  |
| PASS | test branch head at start | d31c775 |
| PASS | the served copy matches the test branch head |  |
| PASS | photo uploads are on in the cleared code |  |
| PASS | import: two photographs and a note become three private draft records | 3 record(s) imported privately. Edit and preview before publishing. |
| PASS | import: both photographs re-encoded to JPEG in the draft (PNG included) |  |
| PASS | import: asset paths are random names, not the file names |  |
| PASS | import: nothing was sent to GitHub by importing |  |
| PASS | review: lists the two photographs to be sent |  |
| PASS | publish 1: published to the test branch | Published (d265496). The live site updates in about a minute. |
| PASS | publish 1: the test branch moved | d31c775 → d265496 |
| PASS | publish 1: one commit, built on the branch head |  |
| PASS | publish 1: the commit holds darkroom.json and exactly the two photographs | assets/darkroom/2366d0a5-8cbd-4604-86ca-d72e4b3078a4.jpg, assets/darkroom/69722721-80d6-40a3-beb7-47c431f0aadf.jpg, data/darkroom.json |
| PASS | publish 1: three records added, the existing ones kept |  |
| PASS | publish 1: records point at their committed photographs; no inline copies or draft fields |  |
| PASS | draft preservation: the published note has the title that was reviewed |  |
| PASS | draft preservation: the rename made in another tab during the review is kept as an unpublished draft change |  |
| PASS | draft preservation: published photographs are referenced, not kept inline, in the draft |  |
| PASS | metadata removal: 2366d0a5-8cbd-4604-86ca-d72e4b3078a4.jpg carries no camera, GPS, date, artist, XMP or comment data | 800x600 JPEG |
| PASS | photo: 2366d0a5-8cbd-4604-86ca-d72e4b3078a4.jpg is a JPEG of at most 1600 px | 800x600 JPEG |
| PASS | metadata removal: 69722721-80d6-40a3-beb7-47c431f0aadf.jpg carries no camera, GPS, date, artist, XMP or comment data | 1600x1067 JPEG |
| PASS | photo: 69722721-80d6-40a3-beb7-47c431f0aadf.jpg is a JPEG of at most 1600 px | 1600x1067 JPEG |
| PASS | import: a third photograph | 1 record(s) imported privately. Edit and preview before publishing. |
| PASS | failed upload: the photo upload fails and the owner is told | Could not publish: GitHub said 500. |
| PASS | failed upload: the test branch did not move (no partial commit) |  |
| PASS | failed upload: the photograph is still in the draft, ready to retry |  |
| PASS | failed upload: earlier unpublished work is still in the draft |  |
| PASS | failed upload: the review stays open to try again |  |
| PASS | recovery: pressing publish again succeeds | Published (35612bc). The live site updates in about a minute. |
| PASS | recovery: one commit on top, with the one new photograph |  |
| PASS | recovery: the earlier rename went out with it |  |
| PASS | metadata removal: the third photograph carries no planted metadata |  |
| PASS | conflict: publishing is refused when the archive changed after the review started | Nothing was published: darkroom.json changed on the live site after you started. Your changes are still in this browser. Press Publish again |
| PASS | conflict: the other change was not overwritten (branch still at it) |  |
| PASS | conflict: the unpublished note is still in the draft |  |
| PASS | conflict: reviewing again against the newer version and publishing succeeds | Published (104490b). The live site updates in about a minute. |
| PASS | conflict: both the other change and this browser's note are in the result |  |
| PASS | conflict: the new commit builds on the other change |  |
| PASS | concurrent change to another file: publishing goes ahead | Published (638a575). The live site updates in about a minute. |
| PASS | concurrent change: built on top of it |  |
| PASS | concurrent change: the other change is kept |  |
| PASS | race: GitHub refuses the branch update (not a fast-forward) and nothing is published | Nothing was published: the live site changed while you were publishing. Your changes are still in this browser. Press Publish again to revie |
| PASS | race: the branch holds the other change, not an overwrite |  |
| PASS | race: the unpublished note is still in the draft |  |
| PASS | race: publishing again succeeds | Published (07a671f). The live site updates in about a minute. |
| PASS | race: the result has both changes |  |
| PASS | no script errors on the page |  |
| PASS | isolation: no request went anywhere but the test repository and branch | none |

Harness: `test-harness/live-test.js`.
