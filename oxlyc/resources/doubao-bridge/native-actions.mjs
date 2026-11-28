import { messageBlocks } from './upstream/turns.mjs';

// Newer desktops can execute inline tools without a delegated task tree or
// artifact. Such results must never be accepted as external Hermes tool work.
export function hasNativeActions(snapshot) {
  const messages = [...snapshot.messages, ...snapshot.nodes.flatMap(node => node.messages)];
  return messages.some(message => messageBlocks(message).some(block =>
    block.content?.generic_tool_block || block.content?.file_operation_block));
}
