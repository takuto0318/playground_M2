'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const acorn = require('acorn');

const rootDir = path.resolve(__dirname, '..');
const appSource = fs.readFileSync(path.join(rootDir, 'app.js'), 'utf8');
const appAst = acorn.parse(appSource, { ecmaVersion: 'latest', sourceType: 'script' });
vm.runInThisContext(
    fs.readFileSync(path.join(rootDir, 'lib', 'TreeMatchLib.js'), 'utf8'),
    { filename: 'TreeMatchLib.js' }
);
const JsonAstImport = require(path.join(rootDir, 'json-ast-import.js'));
const TestTree = useNewTreeClass('JsonAstOptionsAppTree', '__A', '__B');

function extractFunction(name) {
    const declaration = appAst.body.find(node => (
        node.type === 'FunctionDeclaration' && node.id?.name === name
    ));
    assert.ok(declaration, `${name} must exist in app.js`);
    return appSource.slice(declaration.start, declaration.end);
}

const settingsContext = { JsonAstImport };
vm.runInNewContext(`
    ${extractFunction('cloneJsonAstSettings')}
    ${extractFunction('normalizeJsonAstSettings')}
`, settingsContext);

function settings(overrides = {}) {
    return {
        primaryKey: 'type',
        secondaryMode: 'auto',
        secondaryKey: 'name',
        detectionMethod: 'auto-rules',
        rules: [],
        unmatched: 'attribute',
        customFunction: '(node, key) => "attribute"',
        fieldNodeName: '__Field',
        listFieldNodeName: '__ListField',
        fieldNodeRepresentation: 'node-name-primary',
        listFieldNodeRepresentation: 'node-name-primary',
        ...overrides,
    };
}

assert.throws(
    () => settingsContext.normalizeJsonAstSettings(settings({ fieldNodeName: ' ' })),
    /fieldNodeName must be a non-empty string/
);
assert.throws(
    () => settingsContext.normalizeJsonAstSettings(settings({ listFieldNodeName: '' })),
    /listFieldNodeName must be a non-empty string/
);

const normalizedEmptyNames = settingsContext.normalizeJsonAstSettings(settings({
    fieldNodeName: '   ',
    listFieldNodeName: '',
    fieldNodeRepresentation: 'property-name-primary',
    listFieldNodeRepresentation: 'property-name-primary',
}));
assert.equal(normalizedEmptyNames.fieldNodeName, '');
assert.equal(normalizedEmptyNames.listFieldNodeName, '');

const exampleElements = {
    'json-ast-field-node-name': { value: '__Field' },
    'json-ast-list-field-node-name': { value: '__ListField' },
    'json-ast-field-node-representation': { value: 'node-name-primary' },
    'json-ast-list-field-node-representation': { value: 'node-name-primary' },
    'json-ast-field-node-example': { textContent: '' },
    'json-ast-list-field-node-example': { textContent: '' },
};
const exampleContext = {
    document: {
        getElementById(id) {
            return exampleElements[id];
        },
    },
};
vm.runInNewContext(extractFunction('updateJsonAstStructuralExamples'), exampleContext);

exampleContext.updateJsonAstStructuralExamples();
assert.equal(exampleElements['json-ast-field-node-example'].textContent, '__Field#left');
assert.equal(exampleElements['json-ast-list-field-node-example'].textContent, '__ListField#items');

exampleElements['json-ast-field-node-representation'].value = 'property-name-primary';
exampleElements['json-ast-list-field-node-representation'].value = 'property-name-primary';
exampleContext.updateJsonAstStructuralExamples();
assert.equal(exampleElements['json-ast-field-node-example'].textContent, 'left#__Field');
assert.equal(exampleElements['json-ast-list-field-node-example'].textContent, 'items#__ListField');

exampleElements['json-ast-field-node-name'].value = '   ';
exampleElements['json-ast-list-field-node-name'].value = '';
exampleContext.updateJsonAstStructuralExamples();
assert.equal(exampleElements['json-ast-field-node-example'].textContent, 'left');
assert.equal(exampleElements['json-ast-list-field-node-example'].textContent, 'items');

exampleElements['json-ast-field-node-representation'].value = 'node-name-primary';
exampleElements['json-ast-list-field-node-representation'].value = 'node-name-primary';
exampleContext.updateJsonAstStructuralExamples();
assert.equal(exampleElements['json-ast-field-node-example'].textContent, 'Node name is required');
assert.equal(exampleElements['json-ast-list-field-node-example'].textContent, 'Node name is required');

const patternContext = {
    JsonAstImport,
    legacyAstStructuralNodes: new WeakSet(),
};
vm.runInNewContext(`
    ${extractFunction('isNumericText')}
    ${extractFunction('formatPatternAttrValue')}
    ${extractFunction('isStructuralFieldNode')}
    ${extractFunction('formatPatternNodeType')}
    ${extractFunction('nodeToPatternAtom')}
`, patternContext);

const input = {
    type: 'Root',
    left: { type: 'left', name: 'real' },
    items: [
        { type: 'Identifier', name: 'a' },
        null,
        { type: 'Identifier', name: 'b' },
    ],
};
const tree = JsonAstImport.importJsonAst(input, TestTree, {
    fieldNodeName: '',
    listFieldNodeName: '',
    fieldNodeRepresentation: 'property-name-primary',
    listFieldNodeRepresentation: 'property-name-primary',
});
const root = tree.GetRootNode();
const leftWrapper = root.ChildNodeList().find(node => (
    JsonAstImport.getStructuralNodeInfo(node)?.propertyName === 'left'
));
const itemsWrapper = root.ChildNodeList().find(node => (
    JsonAstImport.getStructuralNodeInfo(node)?.propertyName === 'items'
));
const realLeftNode = leftWrapper.NthChildNode(0);

assert.equal(patternContext.nodeToPatternAtom(leftWrapper), 'left');
assert.equal(patternContext.nodeToPatternAtom(itemsWrapper), 'items');
assert.equal(patternContext.nodeToPatternAtom(realLeftNode), 'left#real');
assert.ok(TreeMatchFind(tree, patternContext.nodeToPatternAtom(leftWrapper)).length > 0);
assert.ok(TreeMatchFind(tree, patternContext.nodeToPatternAtom(itemsWrapper)).length > 0);
assert.doesNotMatch(patternContext.nodeToPatternAtom(leftWrapper), /#(?:null|undefined)?$/);
assert.equal(itemsWrapper.NumChildren(), 3);
assert.equal(itemsWrapper.NthChildNode(1), null);

const serializedPattern = JsonAstImport.treeToPatternString(
    tree,
    node => patternContext.nodeToPatternAtom(node, { includeValue: true })
);
assert.doesNotMatch(serializedPattern, /#(?:null|undefined)(?:\s|$|\))/);
const reconstructedTree = TreeConstruct(TestTree, serializedPattern).Tree();
const reconstructedItems = reconstructedTree.GetRootNode().ChildNodeList().find(node => (
    node && node.Attr0() === 'items'
));
assert.equal(reconstructedItems.NumChildren(), 3);
assert.equal(reconstructedItems.NthChildNode(1), null);

const namedTree = JsonAstImport.importJsonAst(input, TestTree, {
    fieldNodeName: '__Field',
    listFieldNodeName: '__ListField',
    fieldNodeRepresentation: 'property-name-primary',
    listFieldNodeRepresentation: 'property-name-primary',
});
const namedLeft = namedTree.GetRootNode().ChildNodeList().find(node => (
    JsonAstImport.getStructuralNodeInfo(node)?.propertyName === 'left'
));
assert.equal(patternContext.nodeToPatternAtom(namedLeft), 'left#"__Field"');
assert.ok(TreeMatchFind(namedTree, patternContext.nodeToPatternAtom(namedLeft)).length > 0);

const applySource = extractFunction('applyJsonAstOptions');
assert.match(applySource, /targetImportStore\.setSettings\('json'/);
assert.doesNotMatch(applySource, /importJsonAstFromPanel|completeCurrentImport|executeMatchWithTree/);

const cancelSource = extractFunction('closeJsonAstOptionsModal');
assert.doesNotMatch(cancelSource, /targetImportStore\.setSettings|completeCurrentImport/);

console.log('json-ast Options app tests: passed');
