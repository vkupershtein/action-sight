**Code Agent Preferences**

- Follow the Single Responsibility Principle. For example, do not include more than one raw or ORM SQL query in a single function.  
- Minimize duplication where reasonable. If multiple modules interact with the same external service, extract the logic into a shared adapter.  
- Avoid inline comments. Ensure every function has a docstring; add one if missing.  
- Rely **entirely** on the Memory Bank to understand the project and continue work effectively. You must read **all** files in the `memory-bank` directory at the start of **every** session - this is not optional.  
- Documentation updates are limited to `README.md` files and files within the `memory-bank` directory.  

**Update the Memory Bank when:**
1. Discovering new project patterns  
2. Implementing significant changes  
3. The user requests **update memory bank** (must review **all** files)  
4. Additional context clarification is needed  

**Create additional files/folders within `memory-bank/` when they help organize:**
1. Complex feature documentation  
2. Integration specifications  
3. API documentation  
4. Testing strategies  
5. Deployment procedures