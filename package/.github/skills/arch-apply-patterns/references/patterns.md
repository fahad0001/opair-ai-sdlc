# Pattern notes

| Problem | Pattern | Use when | Avoid when |
| --- | --- | --- | --- |
| Behaviour varies by type or configuration | Strategy | several variants exist now | one variant today, "maybe more later" |
| Create objects whose type is decided at run time | Factory | construction is complex or conditional | a constructor call is enough |
| Many listeners to one change | Observer / events | listeners come and go | order and error handling must be strict |
| Wrap an outside system | Adapter / anti-corruption layer | the outside model differs from yours | the model is already yours |
| Add behaviour without changing a class | Decorator / middleware | cross-cutting concerns (logging, retry) | one call site |
| Coordinate a multi-step process | Saga / process manager | steps can fail and need compensation | one transaction covers it |
| Read and write models differ | CQRS | read load or shape differs strongly | simple CRUD |
| Keep UI state predictable | Single store, reducers | many components share state | local state is enough |
