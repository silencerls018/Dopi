import { expect, it } from 'vitest';
import { botExecutionKey, validateBotThreadId } from './botSessionIdentity';

it("resumes legacy active sessions and maps new chats to independent persistent ids", () => {
  expect(botExecutionKey("p1", "b1", "oxlyc:workbench:p1:bot:b1:initial")).toBe("oxlyc:bot:p1:b1:active");
  expect(botExecutionKey("p1", "b1", "oxlyc:workbench:p1:bot:b1:new-one")).toBe("oxlyc:bot:p1:b1:new-one");
  expect(botExecutionKey("p2", "b1", "oxlyc:workbench:p2:bot:b1:new-one")).toBe("oxlyc:bot:p2:b1:new-one");
  expect(() => validateBotThreadId("../another-project")).toThrow();
  expect(() => validateBotThreadId("__proto__")).toThrow();
});
