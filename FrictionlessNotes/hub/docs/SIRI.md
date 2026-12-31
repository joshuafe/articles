# Siri on iPhone

Start with **Recall a note** to test read access. This uses Apple Shortcuts and
a deployed hub reachable over HTTPS. You create each shortcut once on the phone.
No Mac has to be awake if the hub is hosted.

1. Follow [the memory setup guide](MEMORY.md) to issue a separate
   token with source `siri`. Start with `read` for lookup and briefing. To save
   notes or tasks, use a dedicated `voice` token. Legacy keys cannot run
   shortcuts. Keep the token out of the URL, shared shortcuts and screenshots.
   Anyone who can edit a shortcut can inspect values stored in it.
2. Open Shortcuts, tap **+**, and name the shortcut **Recall a note**. Add **Ask
   for Input** with input type **Text** and the prompt “What should I look up?”.
3. Add **Get Contents of URL** with
   `https://<your-project-ref>.supabase.co/functions/v1/mcp/shortcuts`. Expand
   the options, choose **POST**, and add a header named `Authorization` with
   value `Bearer <Siri token>`. Set **Request Body** to **JSON**.
4. Add two text fields. Set `action` to the literal `recall`. For `text`, select
   the **Provided Input** variable from step 2. Use the JSON fields so quotes
   and newlines are encoded for you.
5. Add **Get Dictionary Value** for the key `spoken` in the HTTP response. Pass
   it to **Show Result**. Run once on the unlocked phone to approve network
   access, then say “Siri, Recall a note” and provide a short search phrase.
   Siri may speak the result aloud. Use a private setting.

Duplicate the shortcut and change the name, prompt and fields for the other
actions. Omit unused fields entirely. For **Brief me**, remove the input prompt.

| Shortcut         | Literal action | Other JSON fields                        | Tool permitted on the token |
| ---------------- | -------------- | ---------------------------------------- | --------------------------- |
| Recall a note    | `recall`       | `text` search phrase, optional `project` | `search`                    |
| Resume a project | `resume`       | `project` project name                   | `resume_project`            |
| Brief me         | `now`          | None                                     | `now`                       |
| Save a note      | `remember`     | `text` note, optional `project`          | `remember`                  |
| Capture a task   | `capture`      | `text` task for the inbox                | `capture`                   |

**Test the round trip with a voice token.** Save “Sample swatch is cobalt.” In a
different connected assistant, search for “cobalt”. Then ask Siri to recall
“cobalt”. Recall reads the first match. A project briefing includes one open
step if available. Speech is limited to 320 characters.

Only a successful hub response confirms a save. On a timeout, check the hub
before retrying a write. If no result comes back, check the HTTPS address,
header, token permissions, and deployment. There is no offline queue in this
adapter.

[Apple’s HTTP and JSON guide](https://support.apple.com/guide/shortcuts/request-your-first-api-apd58d46713f/ios)
·
[Running shortcuts by voice](https://support.apple.com/guide/shortcuts/run-shortcuts-with-siri-apd07c25bb38/ios)

For the native listening ledger and offline queue, see [Action Button setup](NATIVE-VOICE.md).
