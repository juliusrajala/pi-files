# Worked examples

These paths refer to the Okes repository. Use the examples as design tests, not as required file layouts.

## Telegram: validate the whole reply before sending

**Question:** Can Telegram receive the first agent reply if the last item is invalid?

Before the change, Teleport read the HTTP response, checked that `messages` was an array, and called `trim()` on each item inside the send loop. Given `["First", 42]`, it could send the first reply before the second item failed. The type guard promised more than it checked.

After the change, the caller in `services/teleport/src/webhook.ts` reads in execution order:

```text
handleConversationMessage(identity, text)
  await requestConversationReplies(url, identity, text)
    POST the message
    check the HTTP status
    parse the complete reply as { messages: string[] }
  for each nonblank reply
    await delivery to identity.chatId
```

The client in `services/teleport/src/conversationClient.ts` returns a validated batch or throws. It sends nothing to Telegram. If the send loop starts, every item has passed validation. A later Telegram send can still fail after an earlier send succeeds.

**Contract:** Preserve reply order and skip blank replies. Treat rejection of the whole malformed batch as a bug fix, not a behavior-preserving move. Keep webhook authorization and Telegram formatting in place.

**Test:** In `services/teleport/src/conversationClient.test.ts`, return a batch with a valid first item and an invalid second item. Check that the sender receives only the failure notice. A parser test alone would not detect a premature send.

## Console: share the display rule, not the queries

**Question:** If a jobs refresh fails, should the last successful list disappear?

Before the change, the reader had to inspect the panel branches to understand how missing data differed from an empty list. Health and jobs still needed separate requests and independent results.

In `clients/okes-console/src/operations.tsx`, Operations owns both queries. Each panel passes its result to `QuerySection`. In `clients/okes-console/src/components/querySection.tsx`, an initial error shows that data is unavailable. A failed refresh shows an error beside the cached data. A successful empty list belongs to the jobs renderer, not to the error path.

**Contract:** Preserve independent reads, polling, and manual refresh. State the intended change to error display explicitly. Do not add a shared query controller.

**Test:** In `clients/okes-console/src/operations.test.tsx`, seed the query cache, fail a refresh for the same key, and render the panel. Check the visible data and the error together.
