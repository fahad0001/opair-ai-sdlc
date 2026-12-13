---
name: routing-test
description: "Run the skill-routing check on this model"
args: ""
agent: agent
---

Run `fw routing` in the framework repo. For each prompt, answer only with the one skill you would load. Save the answers as JSON [{"n":1,"skill":"..."}] and run `fw routing --check <file>`.
