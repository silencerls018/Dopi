// Relevant fields from the official models_registry.json, youchuan/text-to-image-v82.
// https://github.com/HM-RunningHub/ComfyUI_RH_OpenAPI/blob/main/models_registry.json
export const youchuanV82 = {
  endpoint: 'youchuan/text-to-image-v82', name_cn: '悠船文生图-v8.2预览版', output_type: 'image', params: [
    { fieldKey: 'prompt', type: 'STRING', required: true },
    { fieldKey: 'chaos', type: 'INT', required: false, defaultValue: 0 },
    { fieldKey: 'quality', type: 'LIST', required: false, options: [{ value: '1' }, { value: '2' }] },
    { fieldKey: 'aspectRatio', type: 'LIST', required: false, options: [{ value: '1:1' }, { value: '16:9' }] },
    { fieldKey: 'hd', type: 'BOOLEAN', required: true, defaultValue: false },
    { fieldKey: 'imageUrl', type: 'IMAGE', required: false, multipleInputs: false, maxInputNum: 1 },
    { fieldKey: 'sref', type: 'IMAGE', required: false, multipleInputs: false, maxInputNum: 1 },
  ],
}
