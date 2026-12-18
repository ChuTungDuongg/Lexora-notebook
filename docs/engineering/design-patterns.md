# GoF design pattern decisions

| Pattern | Status | Decision and simpler alternative | Source and evidence |
| --- | --- | --- | --- |
| Strategy | Implemented | One workflow invokes either the offline or cloud block translation strategy. A branch in every block and outline translation step would duplicate behavior. Engine identity and cloud context still have product-specific policy. This supports OCP and ISP. | `songngu/translation/contracts.py`, `songngu/translation/providers.py`, `songngu/translation/workflow.py`. Adapter substitution and `test_offline_book_stays_offline_when_key_connected`. |
| Factory Method | Rejected | Lazy model creation and injected credential-session construction can use callables. A subclass-based creator hierarchy would have one fixed constructor per adapter and more lifecycle rules. Callable injection supports DIP. | `songngu/server.py`, `songngu/runtime.py` and the offline adapter laziness test. |
| Adapter | Implemented | Wrap the list-based offline API and structured cloud workflow behind the block translation contract. Rewriting the providers would disturb retry and terminology behavior. Both adapters are small and preserve provider-specific failures. This supports ISP and LSP. | `songngu/translation/providers.py`. Offline contract tests, response parser tests and medical pipeline tests. |
| Decorator | Deferred | Existing HTTP retry preserves the provider's policy. A general retry or telemetry wrapper could duplicate requests and add no currently required behavior. Log sanitized failure classes at existing boundaries. | `songngu/translation/openai_luna.py`, `songngu/runtime.py`. Existing retry and sanitization tests. |
| Observer | Already present | Stage callbacks publish extract, draft, edit, repair and layout progress to the worker while the UI polls HTTP. The refactor makes this callback explicit and schedules phase updates on the event loop. A general event bus adds delivery semantics for a single consumer. This supports SRP. | `songngu/translation/medical_pipeline.py`, `songngu/translation/workflow.py`, `songngu/runtime.py`. Medical pipeline stages, disconnect test and browser smoke run. |
| State | Rejected | Persisted flags and queues can be managed by book transition methods. Book pause, refresh, active phase and individual page errors can coexist. A class per state would need a cross-product and a disk-format migration. Transition methods support SRP. | `songngu/books/catalog.py`. Recompile, pause/resume, error recovery and restore tests. |
| Chain of Responsibility | Rejected | Backup validation, quality assessment and the cloud passes have explicit roles and ordering. Each applicable check contributes findings. Named calls expose those dependencies and preserve existing warnings. | `songngu/books/backup.py`, `songngu/translation/medical_quality.py`, `songngu/translation/medical_pipeline.py`. Backup validation and quality tests. |
| Facade | Implemented | The API calls `PageWorkflow.translate_page` through one scheduler. The workflow assembles memory, context, model and layout operations. Exposing those steps to routing would couple HTTP to the orchestration. This supports SRP and DIP. | `songngu/translation/workflow.py`, `songngu/runtime.py`. API translation, correction and export integration tests. |
| Template Method | Rejected | One page orchestration sequence can use injected operations. An inheritance template would spread credential, layout and state assumptions across subclasses. Composition retains the same workflow for both engines. | `songngu/translation/workflow.py`. Both engine paths run through the same existing HTTP tests. |
| Command | Deferred | The worker selects a book and a page from persisted state. A general command dispatcher and serialization format offer little for this one background operation. | `songngu/runtime.py`, `songngu/books/catalog.py`. Queue restart and recompile integration tests protect the current behavior. |

```mermaid
classDiagram
    class TranslationProvider {
        <<protocol>>
        translate(blocks, terms, context, on_stage)
    }
    TranslationProvider <|.. OfflineTranslation
    TranslationProvider <|.. OpenAITranslation
    PageWorkflow --> TranslationProvider
    OfflineTranslation --> OfflineModel
    OpenAITranslation --> StructuredTranslationClient
```
