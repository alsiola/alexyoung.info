---
title: Dealing with Dependabot hell using Open Conduit
description: Build an agent that approves the boring upgrades, fixes the broken ones and only bothers you with the interesting ones. Three steps, about sixty lines of Terraform.
date: 2026-12-30
draft: false
---

Not long ago I closed thirty-odd Dependabot pull requests in one go. I'd rolled the lot into a single branch, fixed what fell over, and swept the originals into the sea.

If you use Dependabot, you probably have a graveyard like that of your own. Each PR is a two-minute job. There are just a lot of them, half have a red cross on, and every one wants you to read somebody else's changelog.

The red crosses come in three kinds:

- **Silly.** Nothing is wrong with the upgrade. Your linter doesn't like the commit message.
- **Real.** The new version changed something, and your code needs to change with it.
- **Impossible.** The upgrade can't work yet, because something else you depend on hasn't caught up.

The first needs a few lines of config. The second needs somebody to do some work. The third needs somebody to make a decision. With [Open Conduit](https://openconduit.net) you choose how much of that an agent does, and how much stays with you.

We'll build it up a step at a time. Each step is a working setup on its own, so stop at whichever one suits you, or change it as you go. Everything is in [an example repo](https://github.com/open-conduit/dependabot-example), with a tag for each step.

## Step 0: no AI yet

Some of the noise goes away with config alone.

```yaml diff title=".github/dependabot.yml"
 version: 2
 updates:
   - package-ecosystem: npm
     directory: /
     schedule:
       interval: weekly
+    cooldown:
+      default-days: 7
+    commit-message:
+      prefix: chore(deps)
+    groups:
+      minor-and-patch:
+        update-types: [minor, patch]
```

Minor and patch versions now arrive together in one PR. Major versions still come one at a time, because they're the ones likely to break something. The cooldown waits until a version has been out for a week, by which time somebody else has usually found out that it's terrible. Security updates don't wait.

Then there's commitlint. If you enforce [Conventional Commits](https://www.conventionalcommits.org/), you may have met this:

```text
✖ subject must not be sentence-case [subject-case]
```

That's a whole failed build because Dependabot wrote "Bump" and not "bump". There's no setting for it. Dependabot looks at your recent commits and guesses whether you like capitals. As far as we can tell, ours guessed wrong because of the `Co-Authored-By: Claude` line on our commits. Our robots had upset our other robot.

So let it have its capital:

```js diff title="commitlint.config.mjs"
 export default {
   extends: ["@commitlint/config-conventional"],
+  ignores: [(message) => /^chore\(deps\): (bump|update) /i.test(message)],
 };
```

That's the silly failures dealt with, and no tokens were harmed.

## Step 1: approve what's fine

Now the agent. It starts with one job: look at each upgrade, and approve it if there's nothing wrong with it.

This is the heart of the Terraform. [The whole file](https://github.com/open-conduit/dependabot-example/blob/step-1/terraform/main.tf) also sets up your workspace, your Claude token and the repository.

```hcl title="terraform/main.tf"
resource "openconduit_scope" "upgrades" {
  workspace_id = openconduit_workspace.main.id
  scope_id     = "upgrades"
  name         = "Upgrades"

  agents = {
    upgrader = {
      repository   = openconduit_github_repository.app.repository
      instructions = file("${path.module}/upgrades.md")
      may          = ["review"]
    }
  }

  triggers = [
    { agent = "upgrader", pull_requests = { authors = ["dependabot[bot]"] } },
  ]
}
```

The trigger starts the agent on every pull request Dependabot opens. The instructions are a page of Markdown that says what you'd tell a new colleague:

```md title="terraform/upgrades.md"
1. Wait for the checks to finish. Don't review while any are running.
2. Find out what the upgrade changes for us. Read the release notes in the
   description, then find where we use the package and check that it still
   works. For a major version, look for breaking changes, and for anything it
   now needs, such as a newer Node.
3. If the checks passed and nothing you found breaks our use, approve. Say in a
   line or two what you checked.
4. Otherwise, request changes. Say what breaks, where, and what it needs.
```

The line that matters most is `may = ["review"]`. That's the complete list of what this agent can do, besides read. It can't push or merge, however persuasive a changelog gets, because Open Conduit checks permissions outside the model. The prompt says what you'd like to happen. `may` says what can.

Waiting costs nothing, either. The agent stops while the checks run, and Open Conduit wakes it when they finish.

To deploy it, you need Terraform 1.11 or later and an [Open Conduit Cloud](https://openconduit.net) account. Make an Admin credential for every workspace under **Settings**, **API credentials**, then:

```sh
git clone https://github.com/open-conduit/dependabot-example
cd dependabot-example && git checkout step-1

export OC_API_TOKEN=occ_…
export TF_VAR_claude_token=…   # from `claude setup-token`, or an Anthropic API key

cd terraform
terraform init
terraform apply -var workspace=Acme -var repository=acme/web
```

Use your own workspace's name and your own repository. The first apply stops with a link to install the GitHub App, because GitHub quite rightly wants a person to agree to that. Click it, apply again, and you're done.

It picks up the PRs that are already open as well as new ones, so the graveyard starts to clear straight away. The boring ones now turn up green, approved, and with a note of what was checked. You press the button.

If that's all you want from it, you're finished. Merging stays with you, and the reading is done.

## Step 2: fix it, or ask

An agent that says "this is broken" is useful in the way a smoke alarm is useful. Let's give it a bucket.

```hcl diff title="terraform/main.tf"
     upgrader = {
       repository   = openconduit_github_repository.app.repository
       instructions = file("${path.module}/upgrades.md")
-      may          = ["review"]
+      may          = ["review", "comment", "push", "ask_people"]
     }
```

With `push` it gets a clone of the repository and can commit to Dependabot's branch. With `ask_people` it can put a question to your team and wait for the answer. The instructions change to say when to do which:

```md diff title="terraform/upgrades.md"
-4. Otherwise, request changes. Say what breaks, where, and what it needs.
+4. Otherwise, choose one:
+   - **It isn't the upgrade's fault.** The check fails on the main branch too, or
+     passes when it's run again. Say so in a comment, and change nothing.
+   - **The fix is small and clear.** Make the smallest change that keeps the
+     upgrade, run the checks it touches, and push it to the pull request's
+     branch. Start the commit message with `chore(deps): `.
+   - **It's anything else:** a migration, no version that works, or a package
+     doing something you wouldn't expect. Push nothing. Ask us, with what breaks
+     and what the choices are, and carry on from the answer.
+
+Never approve a pull request you've pushed to. Say in a comment what you
+changed, and leave the approval to a person.
+
+Never skip or loosen a test, or turn a check off, to get to green. If the checks
+fail twice on your own changes, stop and ask us.
```

The example repo has one of each.

**The small fix** is zod 3 to 4, where `z.record` now needs to be told the type of its keys. The build fails, and one line puts it right:

```ts diff title="src/flags.ts"
 const range = z.string().refine((r) => validRange(r) !== null, "not a version range");
-const config = z.record(range);
+const config = z.record(z.string(), range);
```

**The question** is TypeScript 5 to 7. `openapi-typescript` only accepts TypeScript 5, so npm refuses to install the two together. No amount of cleverness fixes that. You can wait, drop the package or tell Dependabot to stop asking, and which one is up to you. The question appears under **Needs you** in Open Conduit, and the agent sleeps until you answer.

Both happen in real life. In Open Conduit's own repo, [semantic-release 26 turned up at ten past four one morning](https://github.com/open-conduit/open-conduit/pull/2010) and broke the release job. Our agents worked out that it needed a newer Node, updated the workflows, and had it merged in under twenty minutes. In the same batch was [a TypeScript upgrade that couldn't work](https://github.com/open-conduit/open-conduit/pull/2009). They pushed nothing, wrote up what it would need, and left it for me. I closed it later that morning.

### Who marks the homework?

When the agent has written a fix, somebody has to approve it. That can be a person, another agent or the same one. It depends on the repo, how good its tests are and how much you want to read:

| Who approves a fix | How to set it up | What it means |
| --- | --- | --- |
| A person | As in the example | You see every fix. Each one waits until you've looked |
| A second agent | Another scope, with `may = ["review"]` and instructions of its own | A fresh pair of eyes at four in the morning. Both of them are models, and can miss the same thing |
| The same agent | Take "Never approve a pull request you've pushed to" out of the instructions | Nothing waits. Your checks are the only thing between its fix and a merge |

The example has a person do it, and there are two ways to say so. The instructions ask the agent not to approve its own work. GitHub can insist on it, with a rule that wants approval from someone other than the last to push:

```json title=".github/ruleset.json"
{
  "type": "pull_request",
  "parameters": {
    "required_approving_review_count": 1,
    "require_last_push_approval": true,
    "dismiss_stale_reviews_on_push": true
  }
}
```

[The full ruleset](https://github.com/open-conduit/dependabot-example/blob/step-2/.github/ruleset.json) imports under **Settings**, **Rules**, **Rulesets**, once it has the names of your own checks in it. For either of the other two, set `require_last_push_approval` to `false`. Your agents all act on GitHub as the same App, so GitHub can't tell a second one from the first.

## Step 3: let it merge

So far, a person presses the merge button. If you'd like the agent to press it, that's one more word:

```hcl diff title="terraform/main.tf"
-      may          = ["review", "comment", "push", "ask_people"]
+      may          = ["review", "comment", "push", "ask_people", "merge"]
     }
   }
 
   triggers = [
     { agent = "upgrader", pull_requests = { authors = ["dependabot[bot]"] } },
   ]
+
+  budgets = [{ max = 20, period = "week" }]
 }
```

```md diff title="terraform/upgrades.md"
+5. Once it's approved, by you or by a person, merge it. If GitHub refuses, wait
+   for what it says is missing. If a person has asked something or said to hold
+   off, wait until that's settled.
```

The budget is optional, and works at any step. This one holds new runs once the agent has spent $20 in a week.

There's no logic here for deciding what's safe to merge, because you already have some: your branch rules. The agent asks GitHub to merge, and GitHub says yes or no. With the example's settings, that comes out as:

| The upgrade | The agent | You |
| --- | --- | --- |
| Works | Approves and merges it | Do nothing |
| Needs a small fix | Fixes it, and merges once it's approved | Read a small diff |
| Can't work, or needs a migration | Asks | Make a decision |

## Things to know before you choose

- **It handles strangers' code.** From step 2, the agent can run a package's new version on a machine that can push to your repo. Each run gets a runner of its own, and your branch rules apply to the agent as they do to anyone. The cooldown lowers the odds of meeting a bad release, at the price of getting good ones a week later.
- **It can change workflow files.** Agents may edit `.github/workflows` unless you say otherwise, and a workflow can use your secrets. Setting `allow_workflow_changes = false` on an [`openconduit_github`](https://registry.terraform.io/providers/open-conduit/openconduit/latest/docs/resources/github) resource stops that. It would also have stopped the semantic-release fix, so it's a trade either way.
- **Dependabot lets go of a branch once somebody else pushes to it.** It [stops rebasing](https://docs.github.com/en/code-security/dependabot/working-with-dependabot/managing-pull-requests-for-dependency-updates), so conflicts after that belong to the agent, or to you.
- **It costs something.** You pay for the model, and for the time the agent is actually working. Grouping helps most here, because one PR with twenty small upgrades in it is one review.

## The point

There isn't a right place to stop. A side project might let one agent do the lot, and a payments service might never go past step 1. What matters is that it's your call, it's written down in a file you can read, and changing your mind is a one-line diff.

For me, it was about not being asked thirty boring questions to find the one that was interesting. Yours might be different.

The [example repo](https://github.com/open-conduit/dependabot-example) is ready to clone. Your graveyard is waiting.
