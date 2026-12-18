# SOLID principles in SongNgu Notebook

| Principle | Implementation | Evidence |
| --- | --- | --- |
| Single Responsibility | `songngu/server.py` handles HTTP. `songngu/books/catalog.py` owns book state and persistence. `songngu/translation/workflow.py` owns page orchestration. `songngu/pdf/pages.py` performs PDF operations. | Test clients exercise API boundaries. The book and translation contracts import without FastAPI. |
| Open/Closed | Both translation providers implement `TranslationProvider`. The workflow accepts the provider chosen by the application runtime. Another adapter can reuse the workflow and its tests. | `SyntheticOffline` replaces the offline engine through `create_app`. `Synthetic` replaces the structured cloud client. Persisting a third engine identity would require a product and backup-format decision. |
| Liskov Substitution | Providers are synchronous on the model executor, preserve block order and cardinality, and raise before publishing invalid results. Cloud supports scoped errors and its existing connection policy. | `test_offline_adapter_is_lazy_and_rejects_incomplete_stage_results`, structured OpenAI response tests and medical pipeline integration tests. |
| Interface Segregation | Block translation, structured model calls and connection probes have focused protocols. The PDF workflow needs extraction, assessment and heading inference. | The synthetic offline engine has no credentials API. The cloud fake has no PDF capabilities. |
| Dependency Inversion | The page workflow depends on `PdfPages`, `TranslationProvider` and the translation runner. FastAPI's composition root supplies the runtime implementations. | Two-reader isolation and deterministic external-provider tests exercise the same composition path as desktop startup. |

The existing disk layout is a concrete dependency of the application. A general database repository or a dependency injection framework would increase migration scope and offer little value for one local format.
