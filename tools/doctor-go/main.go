// doctor-ast go adapter: go/ast parser, checks empty-block +
// switch-over-kind; closed-set comment annotates. stdin json
// [{file,text}], stdout json findings. parser only, shaping in js.
package main

import (
	"encoding/json"
	"go/ast"
	"go/parser"
	"go/token"
	"os"
	"strconv"
	"strings"
)

type In struct {
	File string `json:"file"`
	Text string `json:"text"`
}
type Out struct {
	File      string `json:"file"`
	Kind      string `json:"kind"`
	Line      int    `json:"line"`
	Segment   string `json:"segment"`
	Annotated bool   `json:"annotated,omitempty"`
}

func main() {
	var items []In
	if err := json.NewDecoder(os.Stdin).Decode(&items); err != nil {
		panic(err)
	}
	out := []Out{}
	for _, item := range items {
		fset := token.NewFileSet()
		f, err := parser.ParseFile(fset, item.File, item.Text, parser.ParseComments)
		if err != nil {
			out = append(out, Out{item.File, "go-unparsed", 1, err.Error(), false})
			continue
		}
		lines := strings.Split(item.Text, "\n")
		line := func(p token.Pos) int { return fset.Position(p).Line }
		closedSet := func(p token.Pos) bool {
			ln := line(p)
			for i := ln - 4; i < ln-1; i++ {
				if i >= 0 && i < len(lines) && strings.Contains(lines[i], "closed-set:") {
					return true
				}
			}
			return false
		}
		ast.Inspect(f, func(n ast.Node) bool {
			switch node := n.(type) {
			case *ast.BlockStmt:
				if len(node.List) == 0 {
					out = append(out, Out{item.File, "empty-block", line(node.Lbrace), "{}", false})
				}
			case *ast.SwitchStmt:
				disc := ""
				switch tag := node.Tag.(type) {
				case *ast.SelectorExpr:
					disc = tag.Sel.Name
				case *ast.Ident:
					disc = tag.Name
				}
				if disc != "Kind" && disc != "Type" && disc != "kind" && disc != "type" {
					return true
				}
				var cases []string
				for _, stmt := range node.Body.List {
					cc, ok := stmt.(*ast.CaseClause)
					if !ok {
						continue
					}
					for _, expr := range cc.List {
						if lit, ok := expr.(*ast.BasicLit); ok && lit.Kind == token.STRING {
							if v, err := strconv.Unquote(lit.Value); err == nil {
								cases = append(cases, v)
							}
						}
					}
				}
				if len(cases) > 0 {
					out = append(out, Out{item.File, "switch-over-kind", line(node.Switch),
						disc + ":" + strings.Join(cases, ","), closedSet(node.Switch)})
				}
			}
			return true
		})
	}
	json.NewEncoder(os.Stdout).Encode(out)
}
